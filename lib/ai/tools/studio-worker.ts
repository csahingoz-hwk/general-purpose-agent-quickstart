import { createHash } from "node:crypto";
import { type ModelMessage, tool } from "ai";
import { z } from "zod";
import { signCloudRelayRequest } from "@/lib/cloud-computer/client";
import { containsRestrictedWorkData } from "@/lib/connectors/google-workspace";
import { inferPrivateFileMediaType } from "@/lib/files/attachment-validator";
import { createSignedFileToken } from "@/lib/files/signed-url";
import {
  getDefaultPrivateFileStore,
  type PrivateFileStore,
} from "@/lib/files/store";

const STUDIO_PATH = "/studio/run";
const WORKER_TIMEOUT_MS = 135_000;
const MAX_HTML_BYTES = 2_000_000;
const MAX_SCENE_BYTES = 64 * 1024;
const MAX_REPORT_BYTES = 64 * 1024;
const MAX_EVIDENCE_BYTES = 12 * 1024 * 1024;
const MAX_RESPONSE_BYTES = Math.ceil((MAX_EVIDENCE_BYTES * 4) / 3) + 4096;
const MAX_ATTEMPTS = 2;

const OUTPUTS = {
  html: ["390x844.png", "1440x900.png"],
  "blender-scene": ["scene.blend", "preview.png"],
  "blender-animation": ["scene.blend", "preview.png", "motion.mp4"],
} as const;

const inputSchema = z
  .object({
    kind: z.enum(["html", "blender-scene", "blender-animation"]),
    source: z.string().min(1).max(MAX_HTML_BYTES),
  })
  .refine(({ kind, source }) => {
    const limit = kind === "html" ? MAX_HTML_BYTES : MAX_SCENE_BYTES;
    return Buffer.byteLength(source) <= limit;
  }, "Studio source exceeds its UTF-8 byte limit.");

type StudioKind = z.infer<typeof inputSchema>["kind"];

const evidenceSchema = z.strictObject({
  status: z.enum(["verified", "failed_checks"]),
  report: z.record(z.string(), z.unknown()),
  files: z
    .array(z.strictObject({ filename: z.string(), base64: z.string().min(1) }))
    .max(3),
});

const reportSchema = z.object({
  passed: z.boolean(),
  sha256: z.string(),
  limitations: z.string().min(1).max(500),
});

const viewportSchema = z.object({
  viewport: z.tuple([z.number().int(), z.number().int()]),
  metrics: z.object({
    title: z.string(),
    textLength: z.number().int().nonnegative(),
    viewport: z.number().int().positive(),
    documentWidth: z.number().int().nonnegative(),
    brokenImages: z.number().int().nonnegative(),
  }),
  issues: z.array(z.string().min(1)),
  screenshot: z.string(),
});

const blenderSchema = z.object({
  blender: z.string().min(1),
  meshes: z.number().int().min(2).max(21),
  camera: z.string().min(1),
  dimensions: z.tuple([z.literal(320), z.literal(180)]),
  files: z.array(z.string()),
  device: z.literal("CPU"),
  animatedObjects: z.number().int().min(0).max(20),
  keyframesVerified: z.number().int().min(0).max(120),
  lastFrame: z.number().int().min(1).max(48),
  motionPreviewFps: z.literal(12).optional(),
});

export function resolveStudioWorkerConfig(
  env: Record<string, string | undefined> = process.env
) {
  const rawUrl = env.STUDIO_WORKER_URL?.trim();
  const secret = env.STUDIO_WORKER_SECRET?.trim();
  if (!rawUrl || !secret || secret.length < 32) {
    return null;
  }
  try {
    const url = new URL(rawUrl);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
      url.username ||
      url.password ||
      (url.pathname !== "/" && url.pathname !== STUDIO_PATH) ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    return { endpoint: new URL(STUDIO_PATH, url).href, secret };
  } catch {
    return null;
  }
}

async function readEvidence(response: Response) {
  if (
    !response.ok ||
    !response.body ||
    Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES
  ) {
    throw new Error("Studio response is unavailable or too large");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        throw new Error("Studio response is too large");
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(
    Buffer.concat(chunks, size)
  );
  return evidenceSchema.parse(JSON.parse(text));
}

function validateReport(
  kind: StudioKind,
  source: Buffer,
  evidence: z.infer<typeof evidenceSchema>
) {
  const { report, status } = evidence;
  const reportJson = JSON.stringify(report);
  const reportBytes = Buffer.byteLength(reportJson);
  if (
    reportBytes > MAX_REPORT_BYTES ||
    containsRestrictedWorkData(reportJson)
  ) {
    throw new Error("Studio report is outside its allowed boundary");
  }
  const summary = reportSchema.parse(report);
  const { passed, sha256 } = summary;
  if (
    passed !== (status === "verified") ||
    sha256 !== createHash("sha256").update(source).digest("hex")
  ) {
    throw new Error("Studio report does not match the source or status");
  }
  if (kind === "html") {
    const views = z.array(viewportSchema).length(2).parse(report.viewports);
    const expected = new Map([
      [390, 844],
      [1440, 900],
    ]);
    for (const {
      viewport: [width, height],
      metrics,
      issues,
      screenshot,
    } of views) {
      if (
        expected.get(width) !== height ||
        metrics.viewport !== width ||
        screenshot !== `${width}x${height}.png` ||
        (issues.length === 0 &&
          (!metrics.title.trim() ||
            !metrics.textLength ||
            metrics.documentWidth > width + 2 ||
            metrics.brokenImages))
      ) {
        throw new Error("Studio viewport evidence is inconsistent");
      }
      expected.delete(width);
    }
    if (views.every(({ issues }) => issues.length === 0) !== passed) {
      throw new Error("Studio viewport checks do not match the status");
    }
    return { report: { ...summary, viewports: views }, reportBytes };
  }
  const scene = blenderSchema.parse(report);
  const expected = OUTPUTS[kind];
  if (
    scene.files.length !== expected.length ||
    expected.some((filename) => !scene.files.includes(filename)) ||
    scene.keyframesVerified < scene.animatedObjects * 2 ||
    scene.keyframesVerified > scene.animatedObjects * 6 ||
    (kind === "blender-animation" &&
      (scene.animatedObjects === 0 || scene.motionPreviewFps !== 12))
  ) {
    throw new Error("Studio Blender evidence is inconsistent");
  }
  return { report: { ...summary, ...scene }, reportBytes };
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function matchesFileType(filename: string, bytes: Buffer): boolean {
  if (filename.endsWith(".png")) {
    const [width, height] =
      filename === "preview.png"
        ? [320, 180]
        : filename.slice(0, -4).split("x").map(Number);
    return (
      bytes.length >= 45 &&
      bytes.subarray(0, 8).equals(PNG_SIGNATURE) &&
      bytes.readUInt32BE(8) === 13 &&
      bytes.toString("ascii", 12, 16) === "IHDR" &&
      bytes.readUInt32BE(16) === width &&
      bytes.readUInt32BE(20) === height &&
      bytes.toString("ascii", bytes.length - 8, bytes.length - 4) === "IEND"
    );
  }
  if (filename === "scene.blend") {
    return (
      bytes.length > 12 &&
      /^BLENDER[_-][vV]\d{3}$/.test(bytes.toString("ascii", 0, 12))
    );
  }
  return (
    filename === "motion.mp4" &&
    bytes.length >= 24 &&
    bytes.toString("ascii", 4, 8) === "ftyp" &&
    bytes.readUInt32BE(0) >= 16 &&
    bytes.readUInt32BE(0) < bytes.length
  );
}

function validateFiles(
  kind: StudioKind,
  evidence: z.infer<typeof evidenceSchema>,
  reportBytes: number
) {
  const expected = new Set<string>(
    evidence.status === "verified" ? OUTPUTS[kind] : []
  );
  if (evidence.files.length !== expected.size) {
    throw new Error("Studio did not return the required artifacts");
  }
  let size = reportBytes;
  return evidence.files.map(({ filename, base64 }) => {
    if (!expected.delete(filename)) {
      throw new Error("Studio returned an unexpected filename");
    }
    const bytes = Buffer.from(base64, "base64");
    size += bytes.length;
    if (
      size > MAX_EVIDENCE_BYTES ||
      bytes.toString("base64") !== base64 ||
      !matchesFileType(filename, bytes)
    ) {
      throw new Error("Studio returned an invalid artifact");
    }
    return { filename, bytes };
  });
}

function countPreviousAttempts(messages: ModelMessage[]): number {
  let count = 0;
  for (const message of messages) {
    if (message.role !== "tool") {
      continue;
    }
    for (const part of message.content) {
      if (
        part.type === "tool-result" &&
        part.toolName === "runStudioJob" &&
        (part.output.type !== "json" ||
          (part.output.value as { workerAttempted?: boolean } | null)
            ?.workerAttempted === true)
      ) {
        count += 1;
      }
    }
  }
  return count;
}

export function createStudioWorkerTool(opts: {
  userId: string;
  config: NonNullable<ReturnType<typeof resolveStudioWorkerConfig>>;
  taskPrompt?: string;
  fileStore?: PrivateFileStore;
  signingSecret?: string;
  fetchImpl?: typeof fetch;
}) {
  let attempts = 0;
  return tool({
    description:
      "Run the offline Studio gate for a personal standalone HTML page or a Blender scene or animation. Send only self-contained HTML or declarative Blender scene JSON (title, objects, box/sphere/cylinder, location, size, RGB color, and optional location keyframes), never employer material, scripts for Blender, credentials, or external resources. Read the returned report and describe its actual checks and limitations. Only status verified with private artifact links is successful evidence. After failed checks, use the report to repair the source once within this task. Never claim verification after a failed, blocked, or unavailable run.",
    inputSchema,
    execute: async (input, options) => {
      const parsed = inputSchema.safeParse(input);
      if (!parsed.success) {
        return {
          status: "invalid_input" as const,
          message:
            "Supply a supported job with source within its UTF-8 byte limit.",
        };
      }
      const { kind, source } = parsed.data;
      if (
        containsRestrictedWorkData(source) ||
        containsRestrictedWorkData(opts.taskPrompt ?? "")
      ) {
        return {
          status: "blocked" as const,
          message: "Employer material cannot go to the personal Studio worker.",
        };
      }
      if (kind !== "html") {
        try {
          const scene = JSON.parse(source);
          if (
            scene === null ||
            typeof scene !== "object" ||
            Array.isArray(scene)
          ) {
            throw new Error("Expected a scene object");
          }
          // Check decoded JSON strings too, so unicode escapes do not hide known work markers.
          if (containsRestrictedWorkData(JSON.stringify(scene))) {
            return {
              status: "blocked" as const,
              message:
                "Employer material cannot go to the personal Studio worker.",
            };
          }
        } catch {
          return {
            status: "invalid_input" as const,
            message: "Supply declarative Blender scene JSON.",
          };
        }
      }
      attempts = Math.max(attempts, countPreviousAttempts(options.messages));
      if (attempts >= MAX_ATTEMPTS) {
        return {
          status: "attempt_limit" as const,
          message:
            "Studio allows one initial attempt and one repair per background task.",
        };
      }
      const timeout = AbortSignal.timeout(WORKER_TIMEOUT_MS);
      const signal = options.abortSignal
        ? AbortSignal.any([options.abortSignal, timeout])
        : timeout;
      if (signal.aborted) {
        return {
          status: "error" as const,
          message: "Studio execution was stopped before the request.",
        };
      }
      const body = JSON.stringify({ kind, source });
      const { timestamp, signature } = signCloudRelayRequest({
        secret: opts.config.secret,
        method: "POST",
        pathname: STUDIO_PATH,
        body,
      });
      attempts += 1;
      const workerAttempted = true as const;
      try {
        const response = await (opts.fetchImpl ?? fetch)(opts.config.endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Sandbox-Timestamp": timestamp,
            "X-Sandbox-Signature": signature,
          },
          body,
          redirect: "error",
          cache: "no-store",
          signal,
        });
        if (response.status === 503 || response.status === 429) {
          await response.body?.cancel().catch(() => undefined);
          return {
            status: "error" as const,
            code: "worker_busy" as const,
            workerAttempted,
            message: "The Studio worker is busy.",
          };
        }
        if (response.status === 504) {
          await response.body?.cancel().catch(() => undefined);
          return {
            status: "error" as const,
            code: "worker_timeout" as const,
            workerAttempted,
            message: "The Studio worker timed out.",
          };
        }
        const evidence = await readEvidence(response);
        const sourceBytes = Buffer.from(source, "utf8");
        const { report, reportBytes } = validateReport(
          kind,
          sourceBytes,
          evidence
        );
        const files = validateFiles(kind, evidence, reportBytes);
        if (evidence.status === "failed_checks") {
          return {
            status: evidence.status,
            workerAttempted,
            report,
          };
        }
        if (kind === "html") {
          files.unshift({ filename: "index.html", bytes: sourceBytes });
        }
        signal.throwIfAborted();
        const store = opts.fileStore ?? getDefaultPrivateFileStore();
        const artifacts: { filename: string; downloadUrl: string }[] = [];
        for (const { filename, bytes } of files) {
          signal.throwIfAborted();
          const contentType = inferPrivateFileMediaType(filename);
          const stored = await store.save({
            userId: opts.userId,
            safeName: filename,
            contentType,
            bytes,
          });
          const token = createSignedFileToken({
            uid: opts.userId,
            fid: stored.fileId,
            name: filename,
            ct: contentType,
            size: bytes.byteLength,
            ref: stored.storageRef,
            secret: opts.signingSecret,
          });
          artifacts.push({
            filename,
            downloadUrl: `/api/files/${encodeURIComponent(token)}?disposition=attachment`,
          });
        }
        signal.throwIfAborted();
        return {
          status: evidence.status,
          workerAttempted,
          report,
          artifacts,
        };
      } catch {
        return {
          status: "error" as const,
          code: timeout.aborted
            ? ("worker_timeout" as const)
            : signal.aborted
              ? ("aborted" as const)
              : ("invalid_or_unavailable_evidence" as const),
          workerAttempted,
          message: signal.aborted
            ? "Studio execution was stopped or timed out."
            : "Studio did not return complete evidence or private artifact downloads could not be saved.",
        };
      }
    },
  });
}
