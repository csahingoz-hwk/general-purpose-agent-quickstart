/**
 * Single source of truth for the Google media and voice model ids
 * (owner's GA list, verified in the Vertex publisher catalog on 1 Dec 2026).
 *
 * Chat/text models live in lib/ai/routing/catalog.ts (Gemini 4 Hydrogen /
 * Neon). This module covers everything else: image, video, video
 * understanding, live voice, TTS and STT.
 *
 * Owner rule: `gemini-3.8-flash` is NEVER used for text/chat. Only the
 * named voice variants (`gemini-3.8-live`, `gemini-3.8-flash-tts`) are
 * allowed, and only on their own lanes.
 *
 * Dependency-free on purpose: imported by browser code (live voice) and
 * Node scripts/tests.
 */

// ---------------------------------------------------------------------------
// Images (generateContent with responseModalities ["IMAGE"], not Imagen :predict)
// ---------------------------------------------------------------------------

export const IMAGE_MODEL_DEFAULT = "gemini-nano-banana-2.1";
/** Studio quality: 4K output, layouts, text-heavy posters. */
export const IMAGE_MODEL_STUDIO = "gemini-3-pro-image";
/** Ultra-low latency drafts/thumbnails. */
export const IMAGE_MODEL_FAST = "gemini-3.1-flash-lite-image";
/** Last link of the fallback chain (404 / 5xx on the models above). */
export const IMAGE_MODEL_FALLBACK = "gemini-3.1-flash-image";

export const IMAGE_MODELS = [
  IMAGE_MODEL_DEFAULT,
  IMAGE_MODEL_STUDIO,
  IMAGE_MODEL_FAST,
  IMAGE_MODEL_FALLBACK,
] as const;
export type ImageModelId = (typeof IMAGE_MODELS)[number];

/** Gemini image models are served from the `global` Vertex location. */
export const IMAGE_MODEL_LOCATION = "global";

/** Retired: must never be called again. */
export const RETIRED_MEDIA_MODELS = [
  "imagen-4.0-generate-001",
  "veo-2.0-generate-001",
] as const;

export type ImageQuality = "default" | "studio" | "fast";

/**
 * Pick the image model for a request. Studio (4K / layouts) → Gemini 3 Pro
 * Image; ultra-low latency → 3.1 Flash Lite Image; everything else → Nano
 * Banana 2.1.
 */
export function selectImageModel(opts?: {
  quality?: ImageQuality;
  imageSize?: "1K" | "2K" | "4K";
  layout?: boolean;
}): ImageModelId {
  if (
    opts?.quality === "studio" ||
    opts?.imageSize === "4K" ||
    opts?.layout === true
  ) {
    return IMAGE_MODEL_STUDIO;
  }
  if (opts?.quality === "fast") {
    return IMAGE_MODEL_FAST;
  }
  return IMAGE_MODEL_DEFAULT;
}

/**
 * The ordered list of models to try: the chosen one first, then
 * nano-banana-2.1 → gemini-3.1-flash-image (no duplicates).
 */
export function imageModelChain(primary: string): string[] {
  return [...new Set([primary, IMAGE_MODEL_DEFAULT, IMAGE_MODEL_FALLBACK])];
}

/** Move to the next model only when this one is missing or broken upstream. */
export function isFallbackStatus(status: number): boolean {
  return status === 404 || status >= 500;
}

// ---------------------------------------------------------------------------
// Video generation / editing
// ---------------------------------------------------------------------------

export const VIDEO_MODEL_DEFAULT = "gemini-omni-1.2-flash";
/** Veo 3.1 Fast: `us-central1` only, long-running `predictLongRunning`. */
export const VIDEO_MODEL_FALLBACK = "veo-3.1-fast-generate-001";
export const VIDEO_MODELS = [
  VIDEO_MODEL_DEFAULT,
  VIDEO_MODEL_FALLBACK,
] as const;
export type VideoModelId = (typeof VIDEO_MODELS)[number];

export const VEO_LOCATION = "us-central1";
export const OMNI_LOCATION = "global";

export function videoModelChain(primary: string = VIDEO_MODEL_DEFAULT) {
  return [...new Set([primary, VIDEO_MODEL_DEFAULT, VIDEO_MODEL_FALLBACK])];
}

export function videoModelLocation(model: string): string {
  return model.startsWith("veo-") ? VEO_LOCATION : OMNI_LOCATION;
}

// ---------------------------------------------------------------------------
// Video understanding (Gemini 4: `global` location only)
// ---------------------------------------------------------------------------

export const VIDEO_UNDERSTANDING_MODELS = [
  "gemini-4-carbon",
  "gemini-4-neon",
  "gemini-4-hydrogen",
] as const;
export const VIDEO_UNDERSTANDING_DEFAULT = "gemini-4-carbon";
export const GEMINI_4_LOCATION = "global";

// ---------------------------------------------------------------------------
// Voice
// ---------------------------------------------------------------------------

export const LIVE_VOICE_MODEL = "gemini-3.8-live";
export const TTS_MODEL = "gemini-3.8-flash-tts";
export const STT_MODEL = "gemini-3.5-transcribe";

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

function bareModelId(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/^google\//, "")
    .replace(/^(?:publishers\/google\/)?models\//, "");
}

/**
 * True for `gemini-3.8-flash` (and any non-voice variant of it) — never
 * allowed as a text/chat model. The TTS and Live variants are allowed only on
 * their own lanes, so they are not "chat" models either.
 */
export function isForbiddenChatModel(id: string): boolean {
  const bare = bareModelId(id);
  return /^gemini-3\.8-flash(?:$|-)/.test(bare) || bare === LIVE_VOICE_MODEL;
}

/** Throw when someone wires a forbidden model into a text/chat path. */
export function assertChatModelAllowed(id: string): string {
  if (isForbiddenChatModel(id)) {
    throw new Error(
      `Blocked model configuration: ${bareModelId(id)} must not be used for text/chat (owner rule).`
    );
  }
  return id;
}

/**
 * Validate an env override for the image model. Only the Gemini image models
 * above are accepted; retired Imagen ids and text models are refused.
 */
export function resolveImageModelOverride(raw: string | undefined): string {
  const configured = bareModelId(raw ?? "");
  if (!configured) {
    return IMAGE_MODEL_DEFAULT;
  }
  if ((IMAGE_MODELS as readonly string[]).includes(configured)) {
    return configured;
  }
  throw new Error(
    `Blocked media model configuration: "${configured}" is not an allowed image model (${IMAGE_MODELS.join(", ")}).`
  );
}

export function resolveVideoModelOverride(raw: string | undefined): string {
  const configured = bareModelId(raw ?? "");
  if (!configured) {
    return VIDEO_MODEL_DEFAULT;
  }
  if ((VIDEO_MODELS as readonly string[]).includes(configured)) {
    return configured;
  }
  throw new Error(
    `Blocked media model configuration: "${configured}" is not an allowed video model (${VIDEO_MODELS.join(", ")}).`
  );
}
