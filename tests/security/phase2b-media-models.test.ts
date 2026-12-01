import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  assertChatModelAllowed,
  IMAGE_MODEL_DEFAULT,
  IMAGE_MODEL_FALLBACK,
  IMAGE_MODEL_FAST,
  IMAGE_MODEL_STUDIO,
  imageModelChain,
  isForbiddenChatModel,
  LIVE_VOICE_MODEL,
  RETIRED_MEDIA_MODELS,
  resolveImageModelOverride,
  STT_MODEL,
  selectImageModel,
  TTS_MODEL,
  VIDEO_MODEL_DEFAULT,
  VIDEO_MODEL_FALLBACK,
  VIDEO_UNDERSTANDING_MODELS,
  videoModelChain,
  videoModelLocation,
} from "@/lib/ai/google-models";
import { chatModels } from "@/lib/ai/models";
import { createInMemoryPrivateFileStore } from "@/lib/files/store";
import {
  generateImage,
  pollVideoOperation,
  runVideoToCompletion,
  startVideoOperation,
} from "@/lib/media/media-studio";
import { createInMemoryVaultStore } from "@/lib/vault/secret-vault";
import { DEFAULT_LIVE_MODEL } from "@/lib/voice/live-protocol";
import { VOICE_STT_GEMINI_MODEL } from "@/lib/voice/voice-service";

const KEY = "test-vault-master-key-32-chars-minimum!!";
const PNG = Buffer.from("\x89PNG\r\n\x1a\nfake", "binary").toString("base64");

function imageResponse() {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [{ inlineData: { mimeType: "image/png", data: PNG } }],
          },
        },
      ],
    }),
    { status: 200 }
  );
}

async function vault() {
  const v = createInMemoryVaultStore(KEY);
  await v.upsertSecret({
    userId: "owner-1",
    name: "GEMINI_API_KEY",
    provider: "google",
    plaintext: "AIzaSyTestFakeKey123456",
  });
  return v;
}

const noopLedger = {
  reserve: () => Promise.resolve("r1"),
  settle: () => Promise.resolve(),
};

test("image model selection: default Nano Banana 2.1, studio/4K/layout → 3 Pro Image, fast → 3.1 Flash Lite Image", () => {
  assert.equal(selectImageModel(), "gemini-nano-banana-2.1");
  assert.equal(selectImageModel({ quality: "studio" }), "gemini-3-pro-image");
  assert.equal(selectImageModel({ imageSize: "4K" }), IMAGE_MODEL_STUDIO);
  assert.equal(selectImageModel({ layout: true }), IMAGE_MODEL_STUDIO);
  assert.equal(
    selectImageModel({ quality: "fast" }),
    "gemini-3.1-flash-lite-image"
  );
  assert.deepEqual(imageModelChain(IMAGE_MODEL_DEFAULT), [
    "gemini-nano-banana-2.1",
    "gemini-3.1-flash-image",
  ]);
  assert.deepEqual(imageModelChain(IMAGE_MODEL_FAST), [
    IMAGE_MODEL_FAST,
    IMAGE_MODEL_DEFAULT,
    IMAGE_MODEL_FALLBACK,
  ]);
  for (const retired of RETIRED_MEDIA_MODELS) {
    assert.throws(() => resolveImageModelOverride(retired), /not an allowed/);
  }
  assert.throws(() => resolveImageModelOverride("gemini-3.8-flash"));
});

test("image generation uses generateContent with IMAGE modality and falls back nano-banana-2.1 → 3.1-flash-image on 404/5xx only", async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fetchImpl: typeof fetch = (url, init) => {
    calls.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    return Promise.resolve(
      calls.length === 1 ? new Response("{}", { status: 503 }) : imageResponse()
    );
  };
  const res = await generateImage({
    userId: "owner-1",
    prompt: "A lighthouse at dawn",
    vaultStore: await vault(),
    fileStore: createInMemoryPrivateFileStore({ secret: KEY }),
    signingSecret: "test-signing-secret-32-chars-minimum!!",
    ledger: noopLedger,
    fetchImpl,
  });
  assert.equal(res.status, "ok");
  if (res.status === "ok") {
    assert.equal(res.model, "gemini-3.1-flash-image");
    assert.deepEqual(res.attempts, [
      { model: "gemini-nano-banana-2.1", status: 503 },
      { model: "gemini-3.1-flash-image", status: 200 },
    ]);
  }
  assert.match(calls[0]?.url ?? "", /gemini-nano-banana-2\.1:generateContent$/);
  assert.match(calls[1]?.url ?? "", /gemini-3\.1-flash-image:generateContent$/);
  assert.ok(calls.every((c) => !c.url.includes(":predict")));
  assert.deepEqual(
    (calls[0]?.body.generationConfig as { responseModalities: string[] })
      .responseModalities,
    ["IMAGE"]
  );

  // 400 is not a fallback reason: the chain stops with an error.
  let count = 0;
  const bad = await generateImage({
    userId: "owner-1",
    prompt: "A lighthouse at dawn",
    vaultStore: await vault(),
    fileStore: createInMemoryPrivateFileStore({ secret: KEY }),
    ledger: noopLedger,
    fetchImpl: () => {
      count += 1;
      return Promise.resolve(new Response("{}", { status: 400 }));
    },
  });
  assert.equal(bad.status, "error");
  assert.equal(count, 1);

  // Studio quality asks for 4K on Gemini 3 Pro Image.
  const studioCalls: Record<string, unknown>[] = [];
  await generateImage({
    userId: "owner-1",
    prompt: "Conference poster layout",
    quality: "studio",
    imageSize: "4K",
    vaultStore: await vault(),
    fileStore: createInMemoryPrivateFileStore({ secret: KEY }),
    ledger: noopLedger,
    fetchImpl: (url, init) => {
      studioCalls.push({
        url: String(url),
        ...JSON.parse(String(init?.body)),
      });
      return Promise.resolve(imageResponse());
    },
  });
  assert.match(String(studioCalls[0]?.url), /gemini-3-pro-image/);
  assert.deepEqual(
    (studioCalls[0]?.generationConfig as { imageConfig: unknown }).imageConfig,
    { aspectRatio: "1:1", imageSize: "4K" }
  );
});

test("video: Omni via the Interactions API first, Veo 3.1 Fast in us-central1 as fallback; a failed Omni job falls back", async () => {
  assert.equal(VIDEO_MODEL_DEFAULT, "gemini-omni-1.2-flash");
  assert.equal(VIDEO_MODEL_FALLBACK, "veo-3.1-fast-generate-001");
  assert.deepEqual(videoModelChain(), [
    VIDEO_MODEL_DEFAULT,
    VIDEO_MODEL_FALLBACK,
  ]);
  assert.equal(videoModelLocation(VIDEO_MODEL_FALLBACK), "us-central1");
  assert.equal(videoModelLocation(VIDEO_MODEL_DEFAULT), "global");

  const auth = {
    kind: "vertex" as const,
    projectId: "proj-1",
    accessToken: "token-not-real",
  };
  const urls: string[] = [];
  const fetchImpl: typeof fetch = (url, init) => {
    const u = String(url);
    urls.push(`${init?.method ?? "GET"} ${u}`);
    if (u.endsWith("/interactions") && init?.method === "POST") {
      return Promise.resolve(
        Response.json({ id: "int-1", status: "in_progress" })
      );
    }
    if (u.includes("/interactions/int-1")) {
      return Promise.resolve(
        Response.json({
          status: "failed",
          errors: [{ message: "Internal error encountered.", code: "x" }],
        })
      );
    }
    if (u.endsWith(":predictLongRunning")) {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.parameters.durationSeconds, 4);
      assert.equal(body.parameters.resolution, "720p");
      return Promise.resolve(
        Response.json({ name: "projects/p/operations/op-1" })
      );
    }
    if (u.endsWith(":fetchPredictOperation")) {
      return Promise.resolve(
        Response.json({
          done: true,
          response: {
            videos: [
              {
                bytesBase64Encoded: Buffer.from("mp4").toString("base64"),
                mimeType: "video/mp4",
              },
            ],
          },
        })
      );
    }
    return Promise.resolve(new Response("{}", { status: 404 }));
  };
  const run = await runVideoToCompletion({
    request: {
      prompt: "waves",
      aspectRatio: "16:9",
      durationSeconds: 4,
      resolution: "720p",
    },
    auth,
    fetchImpl,
    sleep: () => Promise.resolve(),
  });
  assert.equal(run.ok, true);
  if (run.ok) {
    assert.equal(run.model, "veo-3.1-fast-generate-001");
    assert.match(run.failures[0] ?? "", /Internal error encountered/);
  }
  assert.match(
    urls[0] ?? "",
    /^POST https:\/\/aiplatform\.googleapis\.com\/v1beta1\/projects\/proj-1\/locations\/global\/interactions$/
  );
  assert.ok(
    urls.some((u) =>
      u.startsWith(
        "POST https://us-central1-aiplatform.googleapis.com/v1/projects/proj-1/locations/us-central1/publishers/google/models/veo-3.1-fast-generate-001:predictLongRunning"
      )
    )
  );
  assert.ok(!urls.some((u) => /veo-2\.0|imagen-4/.test(u)));

  // 404 at start moves on; 400 stops.
  const started = await startVideoOperation({
    model: VIDEO_MODEL_DEFAULT,
    request: {
      prompt: "x",
      aspectRatio: "16:9",
      durationSeconds: 4,
      resolution: "720p",
    },
    auth,
    fetchImpl: () => Promise.resolve(new Response("{}", { status: 400 })),
  });
  assert.equal(started.ok, false);
  const pending = await pollVideoOperation({
    operation: { kind: "interaction", model: VIDEO_MODEL_DEFAULT, id: "i" },
    auth,
    fetchImpl: () => Promise.resolve(Response.json({ status: "in_progress" })),
  });
  assert.deepEqual(pending, { done: false });
});

test("voice and understanding ids come from one module; gemini-3.8-flash is never a text/chat model", () => {
  assert.equal(LIVE_VOICE_MODEL, "gemini-3.8-live");
  assert.equal(DEFAULT_LIVE_MODEL, LIVE_VOICE_MODEL);
  assert.equal(TTS_MODEL, "gemini-3.8-flash-tts");
  assert.equal(STT_MODEL, "gemini-3.5-transcribe");
  assert.equal(VOICE_STT_GEMINI_MODEL, STT_MODEL);
  assert.deepEqual(
    [...VIDEO_UNDERSTANDING_MODELS],
    ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"]
  );

  for (const id of [
    "gemini-3.8-flash",
    "google/gemini-3.8-flash",
    "models/gemini-3.8-flash",
    "gemini-3.8-flash-tts",
    "gemini-3.8-flash-image",
    "gemini-3.8-live",
  ]) {
    assert.equal(isForbiddenChatModel(id), true, id);
    assert.throws(() => assertChatModelAllowed(id), /must not be used/);
  }
  for (const id of ["gemini-4-hydrogen", "gemini-4-neon", "gemini-4-carbon"]) {
    assert.equal(isForbiddenChatModel(id), false, id);
  }
  // No chat model in the picker is a forbidden one.
  for (const m of chatModels) {
    assert.equal(isForbiddenChatModel(m.id), false, m.id);
  }

  // Source scan: no plain gemini-3.8-flash id in text/chat/voice code, and no
  // retired media id outside the central module.
  for (const file of [
    "lib/ai/providers.ts",
    "lib/ai/models.ts",
    "lib/ai/routing/catalog.ts",
    "lib/ai/escalation.ts",
    "lib/voice/voice-service.ts",
    "lib/voice/live-protocol.ts",
    "lib/voice/live-session.ts",
    "lib/voice/text-agent-handoff.ts",
    "lib/media/media-studio.ts",
    "artifacts/image/document-handler.ts",
    "lib/telegram/conversation.ts",
    "lib/telegram/conversation-runtime.ts",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, /["'`]gemini-3\.8-flash["'`]/, file);
    assert.doesNotMatch(
      src,
      /imagen-4\.0-generate-001|veo-2\.0-generate-001/,
      file
    );
  }
});
