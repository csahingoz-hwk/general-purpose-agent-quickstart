/**
 * Phase 2b media proof: REAL Vertex calls through the dev OIDC → WIF path
 * with the production media code (lib/media/media-studio.ts).
 *
 *   pnpm exec tsx scripts/acceptance/phase2b-media.ts [--only=img,lite,video]
 *
 * img   one image with gemini-nano-banana-2.1 (default model)
 * lite  one image with gemini-3.1-flash-lite-image
 * video one short clip: gemini-omni-1.2-flash first; on failure the chain
 *       falls back to veo-3.1-fast-generate-001 (4 s, 720p, no audio)
 *
 * Only the file store and the usage ledger are in memory (no database).
 * Outputs go to scripts/acceptance/out/ (git-ignored) with
 * phase2b-media-report.json. Prints model names, HTTP codes, latency and
 * sizes only — never tokens or env values. A 429 is retried at most 3 times,
 * 3 minutes apart.
 */
import { config } from "dotenv";

config({ path: ".env.local" });

import { mkdirSync, writeFileSync } from "node:fs";
import {
  IMAGE_MODEL_DEFAULT,
  IMAGE_MODEL_FAST,
  VIDEO_MODEL_DEFAULT,
} from "../../lib/ai/google-models";
import type { UsageLedger } from "../../lib/ai/routing/ledger";
import { createInMemoryPrivateFileStore } from "../../lib/files/store";
import {
  generateImage,
  resolveMediaAuth,
  runVideoToCompletion,
} from "../../lib/media/media-studio";

const OUT = "scripts/acceptance/out";
const only = (
  process.argv.find((a) => a.startsWith("--only="))?.slice(7) ??
  "img,lite,video"
).split(",");

const ledger: UsageLedger = {
  reserve: () => Promise.resolve(`local-${Date.now()}`),
  settle: () => Promise.resolve(),
};
const fileStore = createInMemoryPrivateFileStore({
  secret: "phase2b-local-file-store-secret-32chars!",
});
const signingSecret = "phase2b-local-signing-secret-32-characters!";

type Row = Record<string, unknown>;
const report: { startedAt: string; results: Row[] } = {
  startedAt: new Date().toISOString(),
  results: [],
};

function save() {
  writeFileSync(
    `${OUT}/phase2b-media-report.json`,
    JSON.stringify(report, null, 2)
  );
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function image(label: string, model: string, prompt: string) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const t0 = Date.now();
    const res = await generateImage({
      userId: "00000000-0000-4000-8000-000000000001",
      prompt,
      model,
      aspectRatio: "1:1",
      ledger,
      fileStore,
      signingSecret,
    });
    const ms = Date.now() - t0;
    if (res.status === "ok") {
      const bytes = Buffer.from(res.base64Png, "base64");
      const ext = res.mimeType === "image/jpeg" ? "jpg" : "png";
      const file = `${OUT}/phase2b-${label}.${ext}`;
      writeFileSync(file, bytes);
      const row = {
        label,
        requestedModel: model,
        model: res.model,
        status: "ok",
        latencyMs: ms,
        bytes: bytes.byteLength,
        mimeType: res.mimeType,
        attempts: res.attempts,
        file,
      };
      console.log(JSON.stringify(row));
      report.results.push(row);
      return;
    }
    const attempts = "attempts" in res ? res.attempts : undefined;
    const row = {
      label,
      requestedModel: model,
      status: res.status,
      message: res.message,
      attempts,
      latencyMs: ms,
      try: attempt,
    };
    console.log(JSON.stringify(row));
    report.results.push(row);
    const rateLimited = attempts?.some((a) => a.status === 429);
    if (!rateLimited || attempt === 3) {
      return;
    }
    await sleep(180_000);
  }
}

async function video() {
  const auth = await resolveMediaAuth({
    userId: "local",
    fetchImpl: fetch,
  });
  if (!auth) {
    report.results.push({ label: "video", status: "setup_required" });
    return;
  }
  const t0 = Date.now();
  const started: Row[] = [];
  const run = await runVideoToCompletion({
    request: {
      prompt:
        "A paper boat floating on a calm pond, gentle ripples, soft morning light.",
      aspectRatio: "16:9",
      durationSeconds: 4,
      resolution: "720p",
    },
    auth,
    primary: VIDEO_MODEL_DEFAULT,
    pollMs: 10_000,
    timeoutMs: 8 * 60_000,
    onStarted: (op) => {
      started.push({ model: op.model, at: Date.now() - t0 });
      console.log(`started ${op.model} after ${Date.now() - t0} ms`);
    },
  });
  const ms = Date.now() - t0;
  if (run.ok) {
    const file = `${OUT}/phase2b-video.mp4`;
    writeFileSync(file, run.bytes);
    const row = {
      label: "video",
      model: run.model,
      status: "ok",
      latencyMs: ms,
      bytes: run.bytes.byteLength,
      mimeType: run.mimeType,
      earlierFailures: run.failures,
      started,
      file,
    };
    console.log(JSON.stringify(row));
    report.results.push(row);
    return;
  }
  const row = {
    label: "video",
    status: "failed",
    failures: run.failures,
    started,
    latencyMs: ms,
  };
  console.log(JSON.stringify(row));
  report.results.push(row);
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  if (only.includes("img")) {
    await image(
      "nano-banana-2.1",
      IMAGE_MODEL_DEFAULT,
      "A small red fox sitting in fresh snow, minimal flat illustration."
    );
    save();
  }
  if (only.includes("lite")) {
    await image(
      "flash-lite-image",
      IMAGE_MODEL_FAST,
      "A blue paper airplane on a white desk, simple sketch."
    );
    save();
  }
  if (only.includes("video")) {
    await video();
    save();
  }
}

main().catch((err) => {
  console.error("phase2b-media failed:", err instanceof Error ? err.name : err);
  save();
  process.exit(1);
});
