import { randomUUID } from "node:crypto";
import {
  IMAGE_MODEL_LOCATION,
  type ImageQuality,
  imageModelChain,
  isFallbackStatus,
  resolveImageModelOverride,
  resolveVideoModelOverride,
  selectImageModel,
  VEO_LOCATION,
  videoModelChain,
  videoModelLocation,
} from "@/lib/ai/google-models";
import { vertexEnabled } from "@/lib/ai/routing/catalog";
import { createUsageLedger, type UsageLedger } from "@/lib/ai/routing/ledger";
import {
  getVertexProjectId,
  getVertexWifAccessToken,
} from "@/lib/ai/vertex-auth";
import { vertexHostForLocation } from "@/lib/ai/vertex-location";
import { containsRestrictedWorkData } from "@/lib/connectors/google-workspace";
import { createSignedFileToken } from "@/lib/files/signed-url";
import {
  getDefaultPrivateFileStore,
  type PrivateFileStore,
} from "@/lib/files/store";
import {
  type BackgroundTaskRecord,
  type BackgroundTaskStore,
  createPostgresTaskStore,
} from "@/lib/tasks/runner";
import {
  createPostgresVaultStore,
  type SecretVaultStore,
  VaultError,
} from "@/lib/vault/secret-vault";

/**
 * Media Studio: images through the Gemini image models (generateContent with
 * `responseModalities: ["IMAGE"]`) and video through Gemini Omni (the
 * Interactions API) with Veo 3.1 Fast as the fallback. Model ids live in
 * lib/ai/google-models.ts. The retired Imagen 4 / Veo 2 ids are gone.
 *
 * Auth: Vertex (WIF / metadata token) when configured, otherwise the owner's
 * Gemini API key from the vault. Keys stay server-side.
 */

export const MEDIA_VAULT_SECRET_NAME = "GEMINI_API_KEY";

export function isMediaStudioEnabled(): boolean {
  return process.env.MEDIA_STUDIO_ENABLED !== "false";
}

/** Env override (`GEMINI_IMAGE_MODEL`, legacy `GEMINI_IMAGEN_MODEL`), validated. */
export function resolveImageModelName(opts?: {
  quality?: ImageQuality;
  imageSize?: "1K" | "2K" | "4K";
  layout?: boolean;
}): string {
  const configured =
    process.env.GEMINI_IMAGE_MODEL ?? process.env.GEMINI_IMAGEN_MODEL;
  if (configured?.trim()) {
    return resolveImageModelOverride(configured);
  }
  return selectImageModel(opts);
}

/** Env override (`GEMINI_VIDEO_MODEL`, legacy `GEMINI_VEO_MODEL`), validated. */
export function resolveVideoModelName(): string {
  return resolveVideoModelOverride(
    process.env.GEMINI_VIDEO_MODEL ?? process.env.GEMINI_VEO_MODEL
  );
}

async function readGeminiKeyFromVault(
  userId: string,
  vaultStore?: SecretVaultStore
): Promise<string | null> {
  if (!vaultStore && process.env.GEMINI_API_KEY?.trim()) {
    return process.env.GEMINI_API_KEY.trim();
  }
  const store = vaultStore ?? createPostgresVaultStore();
  try {
    const val = await store.resolveSecret({
      userId,
      name: MEDIA_VAULT_SECRET_NAME,
    });
    return val?.trim() ? val.trim() : null;
  } catch (error) {
    if (error instanceof VaultError) {
      return null;
    }
    throw error;
  }
}

/** How a media call authenticates. */
export type MediaAuth =
  | { kind: "vertex"; projectId: string; accessToken: string }
  | { kind: "api-key"; apiKey: string };

/**
 * Vertex when it is configured (and no vault was injected), else the owner's
 * Gemini API key. Null: media generation is not set up on this server.
 */
export async function resolveMediaAuth(opts: {
  userId: string;
  vaultStore?: SecretVaultStore;
  fetchImpl: typeof fetch;
}): Promise<MediaAuth | null> {
  const injectedKey = opts.vaultStore
    ? await readGeminiKeyFromVault(opts.userId, opts.vaultStore)
    : null;
  if (injectedKey) {
    return { kind: "api-key", apiKey: injectedKey };
  }
  if (vertexEnabled()) {
    const projectId = getVertexProjectId();
    if (!projectId) {
      return null;
    }
    const accessToken = await getVertexWifAccessToken(opts.fetchImpl);
    return { kind: "vertex", projectId, accessToken };
  }
  const key = await readGeminiKeyFromVault(opts.userId, opts.vaultStore);
  return key ? { kind: "api-key", apiKey: key } : null;
}

function authHeaders(auth: MediaAuth): Record<string, string> {
  return auth.kind === "vertex"
    ? {
        "content-type": "application/json",
        Authorization: `Bearer ${auth.accessToken}`,
      }
    : { "content-type": "application/json", "x-goog-api-key": auth.apiKey };
}

/** global / us / eu (`.rep.`) / regional hosts from the shared helper. */
function vertexHost(location: string): string {
  return vertexHostForLocation(location);
}

function vertexModelUrl(
  auth: Extract<MediaAuth, { kind: "vertex" }>,
  location: string,
  model: string,
  method: string
): string {
  return `${vertexHost(location)}/v1/projects/${encodeURIComponent(auth.projectId)}/locations/${location}/publishers/google/models/${encodeURIComponent(model)}:${method}`;
}

const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta";

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------

/** Every finished image is one paid Google image-model call. */
export const IMAGE_COST_NOTE =
  "Cost: this image was one paid Google image-model call; it is logged under Usage.";

export type ImageAttempt = { model: string; status: number | "error" };

export type ImageGenerationResult =
  | {
      status: "ok";
      kind: "image";
      model: string;
      prompt: string;
      /** Base64 image bytes (PNG or JPEG, see `mimeType`). */
      base64Png: string;
      mimeType: string;
      fileId: string;
      fileUrl: string;
      /** ModelUsage row id for this call (display only, D8). */
      usageId: string;
      attempts: ImageAttempt[];
      /** Short plain-language cost note for the reply. */
      costNote: string;
    }
  | {
      status: "blocked_data_boundary" | "setup_required";
      message: string;
    }
  | {
      status: "error";
      message: string;
      attempts?: ImageAttempt[];
    };

type InlinePart = {
  inlineData?: { mimeType?: string; data?: string };
  inline_data?: { mime_type?: string; data?: string };
};

/** First inline image in a generateContent response. */
export function extractInlineImage(
  payload: unknown
): { mimeType: string; data: string } | null {
  const candidates = (
    payload as { candidates?: Array<{ content?: { parts?: InlinePart[] } }> }
  )?.candidates;
  for (const part of candidates?.[0]?.content?.parts ?? []) {
    const data = part.inlineData?.data ?? part.inline_data?.data;
    const mimeType =
      part.inlineData?.mimeType ?? part.inline_data?.mime_type ?? "image/png";
    if (data?.trim() && mimeType.startsWith("image/")) {
      return { mimeType, data: data.trim() };
    }
  }
  return null;
}

function imageRequestBody(opts: {
  prompt: string;
  aspectRatio: string;
  imageSize?: "1K" | "2K" | "4K";
}) {
  return {
    contents: [{ role: "user", parts: [{ text: opts.prompt }] }],
    generationConfig: {
      responseModalities: ["IMAGE"],
      imageConfig: {
        aspectRatio: opts.aspectRatio,
        ...(opts.imageSize ? { imageSize: opts.imageSize } : {}),
      },
    },
  };
}

export async function generateImage(opts: {
  userId: string;
  prompt: string;
  aspectRatio?: "1:1" | "16:9" | "9:16" | "4:3";
  quality?: ImageQuality;
  imageSize?: "1K" | "2K" | "4K";
  /** Explicit model (still walks the fallback chain on 404 / 5xx). */
  model?: string;
  requestId?: string;
  ledger?: UsageLedger;
  vaultStore?: SecretVaultStore;
  fileStore?: PrivateFileStore;
  signingSecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<ImageGenerationResult> {
  const trimmedPrompt = opts.prompt.trim();
  if (!trimmedPrompt || trimmedPrompt.length > 1600) {
    return {
      status: "error",
      message: "Image prompt must be between 1 and 1600 characters.",
    };
  }

  // Hard owner data-governance rule: employer material never leaves for personal Google APIs.
  if (containsRestrictedWorkData(trimmedPrompt)) {
    return {
      status: "blocked_data_boundary",
      message:
        "Blocked by data-governance rule: employer or restricted work prompts cannot be sent to personal Google media endpoints.",
    };
  }

  const primary = opts.model
    ? resolveImageModelOverride(opts.model)
    : resolveImageModelName({
        quality: opts.quality,
        imageSize: opts.imageSize,
      });
  const fetchFn = opts.fetchImpl ?? fetch;
  let auth: MediaAuth | null;
  try {
    auth = await resolveMediaAuth({
      userId: opts.userId,
      vaultStore: opts.vaultStore,
      fetchImpl: fetchFn,
    });
  } catch {
    return {
      status: "error",
      message: "Image generation couldn't connect to Google right now.",
    };
  }
  if (!auth) {
    return {
      status: "setup_required",
      message: "Image generation isn't active on this server yet.",
    };
  }

  // Housekeeping (Phase 3): usage is recorded under the media model itself.
  const ledgerModel = primary;
  const ledger =
    opts.ledger ??
    createUsageLedger(opts.userId, opts.requestId ?? randomUUID());
  const usageId = await ledger
    .begin({
      model: ledgerModel,
      fallbackReason: "media:image",
    })
    .catch(() => `media:${randomUUID()}:image`);
  const settleFailed = (outcome: string) =>
    ledger
      .settle(usageId, ledgerModel, outcome, undefined, 0)
      .catch(() => null);

  const body = JSON.stringify(
    imageRequestBody({
      prompt: trimmedPrompt,
      aspectRatio: opts.aspectRatio ?? "1:1",
      imageSize: opts.imageSize,
    })
  );
  const attempts: ImageAttempt[] = [];
  let image: { mimeType: string; data: string } | null = null;
  let usedModel = primary;

  for (const model of imageModelChain(primary)) {
    const url =
      auth.kind === "vertex"
        ? vertexModelUrl(auth, IMAGE_MODEL_LOCATION, model, "generateContent")
        : `${GEMINI_API}/models/${encodeURIComponent(model)}:generateContent`;
    let response: Response;
    try {
      response = await fetchFn(url, {
        method: "POST",
        headers: authHeaders(auth),
        body,
      });
    } catch {
      attempts.push({ model, status: "error" });
      continue;
    }
    attempts.push({ model, status: response.status });
    if (!response.ok) {
      if (isFallbackStatus(response.status)) {
        continue;
      }
      await settleFailed("media_image_http_error");
      return {
        status: "error",
        message: `Image generation failed with HTTP ${response.status} (${model}).`,
        attempts,
      };
    }
    image = extractInlineImage(await response.json().catch(() => null));
    if (!image) {
      await settleFailed("media_image_empty");
      return {
        status: "error",
        message: `The image model (${model}) answered without an image.`,
        attempts,
      };
    }
    usedModel = model;
    break;
  }

  if (!image) {
    await settleFailed("media_image_unavailable");
    return {
      status: "error",
      message: "Every image model in the fallback chain failed right now.",
      attempts,
    };
  }

  try {
    const bytes = new Uint8Array(Buffer.from(image.data, "base64"));
    const fileStore = opts.fileStore ?? getDefaultPrivateFileStore();
    const contentType =
      image.mimeType === "image/jpeg" || image.mimeType === "image/webp"
        ? image.mimeType
        : "image/png";
    const safeName = `generated-image.${contentType === "image/jpeg" ? "jpg" : contentType === "image/webp" ? "webp" : "png"}`;
    const saved = await fileStore.save({
      userId: opts.userId,
      safeName,
      contentType,
      bytes,
    });
    const signedToken = createSignedFileToken({
      uid: opts.userId,
      fid: saved.fileId,
      name: safeName,
      ct: contentType,
      size: bytes.byteLength,
      ref: saved.storageRef,
      secret: opts.signingSecret,
    });
    // Recorded under the image model that answered (display only, D8).
    await ledger.settle(usageId, usedModel, "media_image_ok");
    return {
      status: "ok",
      kind: "image",
      model: usedModel,
      prompt: trimmedPrompt,
      base64Png: image.data,
      mimeType: image.mimeType,
      fileId: saved.fileId,
      fileUrl: `/api/files/${encodeURIComponent(signedToken)}`,
      usageId,
      attempts,
      costNote: IMAGE_COST_NOTE,
    };
  } catch {
    await settleFailed("media_image_store_error");
    return {
      status: "error",
      message: "The image was generated but could not be saved.",
      attempts,
    };
  }
}

// ---------------------------------------------------------------------------
// Video
// ---------------------------------------------------------------------------

/** A started video job: Omni interaction or Veo long-running operation. */
export type VideoOperation =
  | { kind: "interaction"; model: string; id: string }
  | { kind: "veo"; model: string; name: string };

export type VideoStartResult =
  | { ok: true; operation: VideoOperation }
  | { ok: false; status: number | "error"; message: string };

export type VideoPollResult =
  | { done: false }
  | { done: true; ok: true; bytes: Uint8Array; mimeType: string }
  | { done: true; ok: false; message: string };

export type VideoRequest = {
  prompt: string;
  aspectRatio: "16:9" | "9:16";
  /** Veo: 4, 6 or 8 s. Omni has no duration field; the prompt asks for it. */
  durationSeconds: 4 | 6 | 8;
  /** Veo only. */
  resolution: "720p" | "1080p";
};

function interactionsBase(auth: MediaAuth): string {
  return auth.kind === "vertex"
    ? `${vertexHost("global")}/v1beta1/projects/${encodeURIComponent(auth.projectId)}/locations/global/interactions`
    : `${GEMINI_API}/interactions`;
}

/** Start one video job on one model (no fallback here). */
export async function startVideoOperation(opts: {
  model: string;
  request: VideoRequest;
  auth: MediaAuth;
  fetchImpl?: typeof fetch;
}): Promise<VideoStartResult> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const { request, auth, model } = opts;
  try {
    if (model.startsWith("veo-")) {
      const url =
        auth.kind === "vertex"
          ? vertexModelUrl(auth, VEO_LOCATION, model, "predictLongRunning")
          : `${GEMINI_API}/models/${encodeURIComponent(model)}:predictLongRunning`;
      const response = await fetchFn(url, {
        method: "POST",
        headers: authHeaders(auth),
        body: JSON.stringify({
          instances: [{ prompt: request.prompt }],
          parameters: {
            aspectRatio: request.aspectRatio,
            durationSeconds: request.durationSeconds,
            resolution: request.resolution,
            sampleCount: 1,
            generateAudio: false,
          },
        }),
      });
      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          message: `${model} failed with HTTP ${response.status}.`,
        };
      }
      const body = (await response.json()) as { name?: string };
      return body.name
        ? { ok: true, operation: { kind: "veo", model, name: body.name } }
        : { ok: false, status: 502, message: `${model}: no operation name.` };
    }

    // Gemini Omni: Interactions API only (generateContent is refused).
    const response = await fetchFn(interactionsBase(auth), {
      method: "POST",
      headers: authHeaders(auth),
      body: JSON.stringify({
        model,
        input: `${request.prompt}\n\nShort clip, about ${request.durationSeconds} seconds, ${request.aspectRatio}.`,
        response_modalities: ["video"],
        background: true,
      }),
    });
    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        message: `${model} failed with HTTP ${response.status}.`,
      };
    }
    const body = (await response.json()) as { id?: string };
    return body.id
      ? { ok: true, operation: { kind: "interaction", model, id: body.id } }
      : { ok: false, status: 502, message: `${model}: no interaction id.` };
  } catch (err) {
    return {
      ok: false,
      status: "error",
      message: `${model}: ${err instanceof Error ? err.name : "network error"}.`,
    };
  }
}

type VideoOutput = {
  type?: string;
  data?: string;
  mime_type?: string;
  uri?: string;
};

/** Check a started video job once. */
export async function pollVideoOperation(opts: {
  operation: VideoOperation;
  auth: MediaAuth;
  fetchImpl?: typeof fetch;
}): Promise<VideoPollResult> {
  const fetchFn = opts.fetchImpl ?? fetch;
  const { operation, auth } = opts;
  if (operation.kind === "interaction") {
    const response = await fetchFn(
      `${interactionsBase(auth)}/${encodeURIComponent(operation.id)}`,
      { headers: authHeaders(auth) }
    );
    if (!response.ok) {
      return isFallbackStatus(response.status) && response.status !== 404
        ? { done: false }
        : {
            done: true,
            ok: false,
            message: `${operation.model} poll failed with HTTP ${response.status}.`,
          };
    }
    const body = (await response.json()) as {
      status?: string;
      outputs?: VideoOutput[];
      errors?: Array<{ message?: string; code?: string }>;
    };
    if (body.status === "in_progress" || body.status === "queued") {
      return { done: false };
    }
    const video = body.outputs?.find((o) => o.type === "video" && o.data);
    if (body.status === "completed" && video?.data) {
      return {
        done: true,
        ok: true,
        bytes: new Uint8Array(Buffer.from(video.data, "base64")),
        mimeType: video.mime_type ?? "video/mp4",
      };
    }
    const reason = body.errors?.[0];
    return {
      done: true,
      ok: false,
      message: `${operation.model} ${body.status ?? "failed"}: ${reason?.message ?? "no video"}${reason?.code ? ` (${reason.code})` : ""}`,
    };
  }

  const url =
    auth.kind === "vertex"
      ? vertexModelUrl(
          auth,
          VEO_LOCATION,
          operation.model,
          "fetchPredictOperation"
        )
      : `${GEMINI_API}/${operation.name}`;
  const response = await fetchFn(
    url,
    auth.kind === "vertex"
      ? {
          method: "POST",
          headers: authHeaders(auth),
          body: JSON.stringify({ operationName: operation.name }),
        }
      : { headers: authHeaders(auth) }
  );
  if (!response.ok) {
    return response.status >= 500
      ? { done: false }
      : {
          done: true,
          ok: false,
          message: `${operation.model} poll failed with HTTP ${response.status}.`,
        };
  }
  const body = (await response.json()) as {
    done?: boolean;
    error?: { message?: string };
    response?: {
      videos?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
      generateVideoResponse?: {
        generatedSamples?: Array<{ video?: { uri?: string } }>;
      };
      raiMediaFilteredReasons?: string[];
    };
  };
  if (!body.done) {
    return { done: false };
  }
  const video = body.response?.videos?.[0];
  if (video?.bytesBase64Encoded) {
    return {
      done: true,
      ok: true,
      bytes: new Uint8Array(Buffer.from(video.bytesBase64Encoded, "base64")),
      mimeType: video.mimeType ?? "video/mp4",
    };
  }
  return {
    done: true,
    ok: false,
    message: `${operation.model}: ${body.error?.message ?? body.response?.raiMediaFilteredReasons?.[0] ?? "finished without a video"}`,
  };
}

export type VideoRunResult =
  | {
      ok: true;
      model: string;
      bytes: Uint8Array;
      mimeType: string;
      failures: string[];
    }
  | { ok: false; failures: string[] };

/**
 * Start → poll → on failure (HTTP 404/5xx at start, or a failed job) move to
 * the next model in the chain (Omni → Veo 3.1 Fast).
 */
export async function runVideoToCompletion(opts: {
  request: VideoRequest;
  auth: MediaAuth;
  primary?: string;
  fetchImpl?: typeof fetch;
  pollMs?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onStarted?: (operation: VideoOperation) => void | Promise<void>;
}): Promise<VideoRunResult> {
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const pollMs = opts.pollMs ?? 10_000;
  const failures: string[] = [];
  for (const model of videoModelChain(opts.primary)) {
    const started = await startVideoOperation({
      model,
      request: opts.request,
      auth: opts.auth,
      fetchImpl: opts.fetchImpl,
    });
    if (!started.ok) {
      failures.push(started.message);
      if (started.status === "error" || isFallbackStatus(started.status)) {
        continue;
      }
      return { ok: false, failures };
    }
    await opts.onStarted?.(started.operation);
    const deadline = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
    let finished: VideoPollResult = { done: false };
    while (!finished.done && Date.now() < deadline) {
      await sleep(pollMs);
      finished = await pollVideoOperation({
        operation: started.operation,
        auth: opts.auth,
        fetchImpl: opts.fetchImpl,
      }).catch(() => ({ done: false }) as VideoPollResult);
    }
    if (finished.done && finished.ok) {
      return {
        ok: true,
        model,
        bytes: finished.bytes,
        mimeType: finished.mimeType,
        failures,
      };
    }
    failures.push(
      finished.done ? finished.message : `${model}: timed out while polling`
    );
  }
  return { ok: false, failures };
}

export type VideoGenerationResult =
  | {
      status: "queued";
      kind: "video";
      model: string;
      prompt: string;
      task: BackgroundTaskRecord;
      /** ModelUsage row id for this call (display only, D8). */
      usageId: string;
    }
  | {
      status: "blocked_data_boundary" | "setup_required";
      message: string;
    }
  | {
      status: "error";
      message: string;
    };

/**
 * Queue a video. A `media_gen` task records it; the job itself runs in
 * `background` (Next.js `after()` in routes/tools): start → poll → fallback,
 * then the file is saved and the task finishes `succeeded` with the file
 * link, or `failed` with every model's reason. Without `background` the task
 * fails at once instead of sitting in `running` forever.
 */
export async function generateVideo(opts: {
  userId: string;
  prompt: string;
  aspectRatio?: "16:9" | "9:16";
  durationSeconds?: 4 | 6 | 8;
  requestId?: string;
  ledger?: UsageLedger;
  vaultStore?: SecretVaultStore;
  taskStore?: BackgroundTaskStore;
  fileStore?: PrivateFileStore;
  signingSecret?: string;
  fetchImpl?: typeof fetch;
  background?: (work: () => Promise<void>) => void;
  pollMs?: number;
}): Promise<VideoGenerationResult> {
  const trimmedPrompt = opts.prompt.trim();
  if (!trimmedPrompt || trimmedPrompt.length > 1600) {
    return {
      status: "error",
      message: "Video prompt must be between 1 and 1600 characters.",
    };
  }
  if (containsRestrictedWorkData(trimmedPrompt)) {
    return {
      status: "blocked_data_boundary",
      message:
        "Blocked by data-governance rule: employer or restricted work prompts cannot be sent to personal Google media endpoints.",
    };
  }

  const primary = resolveVideoModelName();
  const fetchFn = opts.fetchImpl ?? fetch;
  let auth: MediaAuth | null;
  try {
    auth = await resolveMediaAuth({
      userId: opts.userId,
      vaultStore: opts.vaultStore,
      fetchImpl: fetchFn,
    });
  } catch {
    return {
      status: "error",
      message: "Video generation couldn't connect to Google right now.",
    };
  }
  if (!auth) {
    return {
      status: "setup_required",
      message:
        "Video generation isn't connected yet — nothing was started or charged.",
    };
  }
  const mediaAuth = auth;

  // Housekeeping (Phase 3): usage is recorded under the media model itself.
  const ledgerModel = primary;
  const ledger =
    opts.ledger ??
    createUsageLedger(opts.userId, opts.requestId ?? randomUUID());
  const usageId = await ledger
    .begin({
      model: ledgerModel,
      fallbackReason: "media:video",
    })
    .catch(() => `media:${randomUUID()}:video`);

  const taskStore = opts.taskStore ?? createPostgresTaskStore();
  let task = await taskStore.enqueueTask({
    userId: opts.userId,
    kind: "media_gen",
    title: `Video clip: ${trimmedPrompt.slice(0, 64)}`,
    prompt: trimmedPrompt,
    riskLevel: "medium",
  });

  if (!opts.background) {
    const message =
      "Video generation isn't connected yet (no background runner to poll the job), so nothing was started.";
    await ledger
      .settle(usageId, ledgerModel, "media_video_no_runner", undefined, 0)
      .catch(() => null);
    task =
      (await taskStore.transitionTask({
        userId: opts.userId,
        id: task.id,
        status: "failed",
        stepMessage: message,
        error: message,
      })) ?? task;
    return { status: "error", message };
  }

  task =
    (await taskStore.transitionTask({
      userId: opts.userId,
      id: task.id,
      status: "running",
      stepMessage: `Starting video (${videoModelChain(primary).join(" → ")})`,
    })) ?? task;

  const taskId = task.id;
  const request: VideoRequest = {
    prompt: trimmedPrompt,
    aspectRatio: opts.aspectRatio ?? "16:9",
    durationSeconds: opts.durationSeconds ?? 4,
    resolution: "720p",
  };
  opts.background(async () => {
    const run = await runVideoToCompletion({
      request,
      auth: mediaAuth,
      primary,
      fetchImpl: fetchFn,
      pollMs: opts.pollMs,
      onStarted: async (operation) => {
        await taskStore
          .transitionTask({
            userId: opts.userId,
            id: taskId,
            status: "running",
            stepMessage: `Started on ${operation.model} (location ${videoModelLocation(operation.model)})`,
          })
          .catch(() => null);
      },
    }).catch(
      (err): VideoRunResult => ({
        ok: false,
        failures: [err instanceof Error ? err.message : "video run failed"],
      })
    );
    if (!run.ok) {
      const message = `Video generation failed: ${run.failures.join(" | ")}`;
      await ledger
        .settle(usageId, ledgerModel, "media_video_failed", undefined, 0)
        .catch(() => null);
      await taskStore
        .transitionTask({
          userId: opts.userId,
          id: taskId,
          status: "failed",
          stepMessage: message,
          error: message,
        })
        .catch(() => null);
      return;
    }
    try {
      const fileStore = opts.fileStore ?? getDefaultPrivateFileStore();
      const safeName = "generated-video.mp4";
      const saved = await fileStore.save({
        userId: opts.userId,
        safeName,
        contentType: "video/mp4",
        bytes: run.bytes,
      });
      const token = createSignedFileToken({
        uid: opts.userId,
        fid: saved.fileId,
        name: safeName,
        ct: "video/mp4",
        size: run.bytes.byteLength,
        ref: saved.storageRef,
        secret: opts.signingSecret,
      });
      await ledger
        .settle(usageId, run.model, "media_video_ok")
        .catch(() => null);
      await taskStore.transitionTask({
        userId: opts.userId,
        id: taskId,
        status: "succeeded",
        stepMessage: `Video ready (${run.model}, ${run.bytes.byteLength} bytes)`,
        output: `Video ready (${run.model}): /api/files/${encodeURIComponent(token)}`,
      });
    } catch {
      await taskStore
        .transitionTask({
          userId: opts.userId,
          id: taskId,
          status: "failed",
          stepMessage: "The video was generated but could not be saved.",
          error: "The video was generated but could not be saved.",
        })
        .catch(() => null);
    }
  });

  return {
    status: "queued",
    kind: "video",
    model: primary,
    prompt: trimmedPrompt,
    task,
    usageId,
  };
}
