import { randomUUID } from "node:crypto";
import { STT_MODEL } from "@/lib/ai/google-models";
import { vertexEnabled } from "@/lib/ai/routing/catalog";
import {
  getVertexProjectId,
  getVertexWifAccessToken,
} from "@/lib/ai/vertex-auth";
import { vertexPublisherModelUrl } from "@/lib/ai/vertex-location";
import { containsRestrictedWorkData } from "@/lib/connectors/google-workspace";
import {
  createPostgresVaultStore,
  type SecretVaultStore,
  VaultError,
} from "@/lib/vault/secret-vault";
import { DEFAULT_LIVE_MODEL, isAllowedLiveModel } from "./live-protocol";

export const MAX_VOICE_MEMO_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_AUDIO_MIME_TYPES = [
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/wav",
  "audio/x-m4a",
] as const;

export type AllowedAudioMimeType = (typeof ALLOWED_AUDIO_MIME_TYPES)[number];

// STT uses the dedicated transcription model (owner's GA list,
// lib/ai/google-models.ts). gemini-3.8-flash is never used for text here.
export const VOICE_STT_GEMINI_MODEL = STT_MODEL;
export const VOICE_STT_OPENAI_MODEL = "gpt-4o-mini-transcribe";
export const DEFAULT_GEMINI_LIVE_MODEL = DEFAULT_LIVE_MODEL;

export const VOICE_STT_SPORTS_VOCABULARY_HINT =
  "Şampiyonlar Ligi, Shakhtar Donetsk, Fenerbahçe, Galatasaray, Beşiktaş, Trabzonspor, Süper Lig, UEFA";

const VOICE_STT_PROMPT = `Transcribe this voice memo verbatim in its spoken language (English or Turkish). Return only the transcript text with no commentary. Pay attention to proper names when spoken (for example: ${VOICE_STT_SPORTS_VOCABULARY_HINT}).`;

export const VOICE_VAULT_SECRET_NAMES = {
  geminiApiKey: "GEMINI_API_KEY",
  openaiApiKey: "OPENAI_VOICE_API_KEY",
} as const;

export function isVoiceEnabled(): boolean {
  return process.env.VOICE_ENABLED !== "false";
}

export function resolveLiveVoiceModelName(): string {
  const configured = (process.env.GEMINI_LIVE_MODEL ?? "").trim();
  if (!configured) {
    return DEFAULT_GEMINI_LIVE_MODEL;
  }
  // Only Gemini *Live* voice models are allowed here; 3.x text/Flash models stay blocked.
  if (!isAllowedLiveModel(configured)) {
    throw new Error(
      "Blocked voice model configuration: only Gemini Live voice models are allowed (3.x text models are disallowed by owner policy)."
    );
  }
  return configured;
}

export function validateAudioUpload(opts: {
  declaredType: string;
  bytes: Uint8Array;
}):
  | { valid: true; mimeType: AllowedAudioMimeType; size: number }
  | { valid: false; error: string } {
  const size = opts.bytes.byteLength;
  if (size === 0) {
    return { valid: false, error: "Recorded audio clip is empty" };
  }
  if (size > MAX_VOICE_MEMO_BYTES) {
    return {
      valid: false,
      error: "Voice memo exceeds the 10MB size limit",
    };
  }

  const baseMime = (opts.declaredType.split(";")[0] ?? "").trim().toLowerCase();
  if (baseMime === "audio/mp3") {
    return { valid: true, mimeType: "audio/mpeg", size };
  }
  if (baseMime === "audio/m4a") {
    return { valid: true, mimeType: "audio/x-m4a", size };
  }
  if ((ALLOWED_AUDIO_MIME_TYPES as readonly string[]).includes(baseMime)) {
    return {
      valid: true,
      mimeType: baseMime as AllowedAudioMimeType,
      size,
    };
  }
  return {
    valid: false,
    error: "Unsupported audio format (use WebM, Ogg, MP4/M4A, WAV, or MP3)",
  };
}

export function estimateAudioTokens(byteLength: number): {
  estimatedSeconds: number;
  estimatedInputTokens: number;
} {
  // ~16 KB/s typical Opus/AAC voice bitrate; ~27 audio tokens/sec
  const estimatedSeconds = Math.max(1, Math.ceil(byteLength / 16_000));
  const estimatedInputTokens = estimatedSeconds * 27;
  return { estimatedSeconds, estimatedInputTokens };
}

export type VoiceTranscriptionResult =
  | {
      status: "ok";
      transcript: string;
      provider: "gemini" | "openai";
      model: string;
      estimatedSeconds: number;
      estimatedInputTokens: number;
    }
  | {
      status: "setup_required";
      message: string;
    }
  | {
      status: "blocked_data_boundary";
      message: string;
    }
  | {
      status: "error";
      message: string;
    };

export async function transcribeVoiceMemo(opts: {
  userId: string;
  mimeType: AllowedAudioMimeType;
  bytes: Uint8Array;
  vaultStore?: SecretVaultStore;
  fetchImpl?: typeof fetch;
}): Promise<VoiceTranscriptionResult> {
  if (!isVoiceEnabled()) {
    return {
      status: "setup_required",
      message: "Voice dictation is turned off right now.",
    };
  }

  const store = opts.vaultStore ?? createPostgresVaultStore();
  const fetchFn = opts.fetchImpl ?? fetch;
  const { estimatedSeconds, estimatedInputTokens } = estimateAudioTokens(
    opts.bytes.byteLength
  );

  let geminiKey: string | null = null;
  let openaiKey: string | null = null;
  const canUseVertex = !opts.vaultStore && vertexEnabled();

  if (!canUseVertex) {
    try {
      [geminiKey, openaiKey] = await Promise.all([
        store.resolveSecret({
          userId: opts.userId,
          name: VOICE_VAULT_SECRET_NAMES.geminiApiKey,
        }),
        store.resolveSecret({
          userId: opts.userId,
          name: VOICE_VAULT_SECRET_NAMES.openaiApiKey,
        }),
      ]);
    } catch (err) {
      if (err instanceof VaultError) {
        return {
          status: "setup_required",
          message:
            "Secure storage isn't ready yet. Open Setup to check connection status.",
        };
      }
      return {
        status: "error",
        message: "Could not access voice settings right now.",
      };
    }
  }

  // Primary zero-key production route: Google Cloud Vertex AI transcription model
  // via WIF Google AI Ultra credit — zero pay-per-use APIs).
  if (canUseVertex) {
    const projectId = getVertexProjectId();
    const accessToken = await getVertexWifAccessToken(fetchFn).catch(
      () => null
    );
    if (!projectId || !accessToken) {
      return {
        status: "error",
        message: "Voice transcription couldn't connect to Vertex AI right now.",
      };
    }
    const vertexUrl = vertexPublisherModelUrl({
      projectId,
      location: "global",
      model: VOICE_STT_GEMINI_MODEL,
      method: "generateContent",
    });
    const audioBase64 = Buffer.from(opts.bytes).toString("base64");
    const response = await fetchFn(vertexUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: VOICE_STT_PROMPT,
              },
              {
                inlineData: {
                  mimeType: opts.mimeType,
                  data: audioBase64,
                },
              },
            ],
          },
        ],
        generationConfig: {
          maxOutputTokens: 2048,
        },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    }).catch(() => null);

    if (!response || !response.ok) {
      return {
        status: "error",
        message: "Voice transcription couldn't complete right now.",
      };
    }

    const body = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
      }>;
    };
    const text =
      body.candidates?.[0]?.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text ?? "")
        .join("")
        .trim() ?? "";

    if (containsRestrictedWorkData(text)) {
      return {
        status: "blocked_data_boundary",
        message:
          "Transcript blocked: personal Google AI must not be used for Korn Ferry / employer work material.",
      };
    }

    return {
      status: "ok",
      transcript: text,
      provider: "gemini",
      model: VOICE_STT_GEMINI_MODEL,
      estimatedSeconds,
      estimatedInputTokens,
    };
  }

  // Prefer OpenAI STT if configured when owner wants non-Google processing; otherwise the Gemini transcription model
  if (geminiKey?.trim()) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${VOICE_STT_GEMINI_MODEL}:generateContent`;
    const audioBase64 = Buffer.from(opts.bytes).toString("base64");

    const response = await fetchFn(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": geminiKey.trim(),
      },
      body: JSON.stringify({
        contents: [
          {
            role: "user",
            parts: [
              {
                text: VOICE_STT_PROMPT,
              },
              {
                inlineData: {
                  mimeType: opts.mimeType,
                  data: audioBase64,
                },
              },
            ],
          },
        ],
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    }).catch(() => null);

    if (!response || !response.ok) {
      return {
        status: "error",
        message: "Voice transcription couldn't complete right now.",
      };
    }

    const body = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };
    const text =
      body.candidates?.[0]?.content?.parts
        ?.map((p) => p.text ?? "")
        .join("")
        .trim() ?? "";

    if (containsRestrictedWorkData(text)) {
      return {
        status: "blocked_data_boundary",
        message:
          "Transcript blocked: personal Gemini API must not be used for Korn Ferry / employer work material.",
      };
    }

    return {
      status: "ok",
      transcript: text,
      provider: "gemini",
      model: VOICE_STT_GEMINI_MODEL,
      estimatedSeconds,
      estimatedInputTokens,
    };
  }

  if (openaiKey?.trim()) {
    const form = new FormData();
    form.append(
      "file",
      new Blob([Buffer.from(opts.bytes)], { type: opts.mimeType }),
      "memo.webm"
    );
    form.append("model", VOICE_STT_OPENAI_MODEL);
    form.append("prompt", VOICE_STT_SPORTS_VOCABULARY_HINT);

    const response = await fetchFn(
      "https://api.openai.com/v1/audio/transcriptions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${openaiKey.trim()}`,
        },
        body: form,
        cache: "no-store",
        signal: AbortSignal.timeout(25_000),
      }
    ).catch(() => null);

    if (!response || !response.ok) {
      return {
        status: "error",
        message: "Voice transcription couldn't complete right now.",
      };
    }

    const json = (await response.json()) as { text?: string };
    return {
      status: "ok",
      transcript: (json.text ?? "").trim(),
      provider: "openai",
      model: VOICE_STT_OPENAI_MODEL,
      estimatedSeconds,
      estimatedInputTokens,
    };
  }

  return {
    status: "setup_required",
    message:
      "Voice transcription isn't active yet. Open Setup to check connection status.",
  };
}

export type LiveVoiceSessionDescriptor =
  | {
      status: "ready";
      sessionId: string;
      model: string;
      billingNotice: string;
      dataBoundaryNotice: string;
      estimatedTokensPerMinute: number;
      expiresAt: string;
    }
  | {
      status: "setup_required";
      message: string;
    };

export async function createLiveVoiceSessionDescriptor(opts: {
  userId: string;
  vaultStore?: SecretVaultStore;
}): Promise<LiveVoiceSessionDescriptor> {
  if (!isVoiceEnabled()) {
    return {
      status: "setup_required",
      message: "Live voice is turned off right now.",
    };
  }

  const model = resolveLiveVoiceModelName();
  const store = opts.vaultStore ?? createPostgresVaultStore();
  const builtInVoiceReady = vertexEnabled();

  try {
    const geminiKey = await store
      .resolveSecret({
        userId: opts.userId,
        name: VOICE_VAULT_SECRET_NAMES.geminiApiKey,
      })
      .catch(() => null);
    if (!geminiKey?.trim() && !builtInVoiceReady) {
      return {
        status: "setup_required",
        message:
          "Live speech is ready once your assistant model lane is active.",
      };
    }

    return {
      status: "ready",
      sessionId: randomUUID(),
      model,
      billingNotice: geminiKey?.trim()
        ? "Paid per-use Gemini Live API via Google Cloud Billing."
        : "Included with your workspace assistant lane.",
      dataBoundaryNotice:
        "Personal assistant use only — do not discuss Korn Ferry or employer confidential material.",
      estimatedTokensPerMinute: 1620,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    };
  } catch {
    if (builtInVoiceReady) {
      return {
        status: "ready",
        sessionId: randomUUID(),
        model,
        billingNotice: "Included with your workspace assistant lane.",
        dataBoundaryNotice: "Personal assistant use only.",
        estimatedTokensPerMinute: 1620,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      };
    }
    return {
      status: "setup_required",
      message: "Live speech is not available right now.",
    };
  }
}

export function splitCompletedSentence(buffer: string): {
  sentence: string | null;
  rest: string;
} {
  const match = buffer.match(/^([\s\S]{14,}?[.!?;:]+)(?:\s+|$)([\s\S]*)$/);
  if (!match) {
    return { sentence: null, rest: buffer };
  }
  return {
    sentence: match[1].trim(),
    rest: match[2] ?? "",
  };
}

export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/[*_`#~>]+/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
