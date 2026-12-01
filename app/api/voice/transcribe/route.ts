import { NextResponse } from "next/server";
import { auth } from "@/app/(auth)/auth";
import { vertexEnabled } from "@/lib/ai/routing/catalog";
import { isOwnerSession } from "@/lib/auth/require-owner";
import { createPostgresVaultStore } from "@/lib/vault/secret-vault";
import {
  isVoiceEnabled,
  transcribeVoiceMemo,
  VOICE_VAULT_SECRET_NAMES,
  validateAudioUpload,
} from "@/lib/voice/voice-service";

export async function GET() {
  const session = await auth();
  if (!isOwnerSession(session)) {
    return NextResponse.json(
      { serverSttReady: false, liveReady: false },
      { status: 401 }
    );
  }

  const vertexReady = vertexEnabled();

  if (!isVoiceEnabled()) {
    return NextResponse.json({
      serverSttReady: vertexReady,
      liveReady: false,
    });
  }

  try {
    const store = createPostgresVaultStore();
    const [geminiKey, openAiKey] = await Promise.all([
      store
        .resolveSecret({
          userId: session.user.id,
          name: VOICE_VAULT_SECRET_NAMES.geminiApiKey,
        })
        .catch(() => null),
      store
        .resolveSecret({
          userId: session.user.id,
          name: VOICE_VAULT_SECRET_NAMES.openaiApiKey,
        })
        .catch(() => null),
    ]);
    const hasGemini =
      Boolean(geminiKey?.trim()) || Boolean(process.env.GEMINI_API_KEY?.trim());
    const hasOpenAi = Boolean(openAiKey?.trim());
    return NextResponse.json({
      serverSttReady: vertexReady || hasGemini || hasOpenAi,
      liveReady: vertexReady || hasGemini,
    });
  } catch {
    return NextResponse.json({
      serverSttReady: vertexReady,
      liveReady: vertexReady || Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  }
}

export async function POST(request: Request) {
  const session = await auth();
  if (!isOwnerSession(session)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const formData = await request.formData();
    const audio = formData.get("audio");
    if (!(audio instanceof Blob)) {
      return NextResponse.json(
        { error: "Missing audio file" },
        { status: 400 }
      );
    }

    const bytes = new Uint8Array(await audio.arrayBuffer());
    const validated = validateAudioUpload({
      declaredType: audio.type,
      bytes,
    });

    if (!validated.valid) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }

    const result = await transcribeVoiceMemo({
      userId: session.user.id,
      mimeType: validated.mimeType,
      bytes,
    });

    if (result.status === "setup_required") {
      return NextResponse.json(
        {
          status: "setup_required",
          message:
            "Server voice transcription isn't active on this preview yet.",
        },
        { status: 503 }
      );
    }
    if (result.status === "blocked_data_boundary") {
      return NextResponse.json(result, { status: 422 });
    }
    if (result.status === "error") {
      return NextResponse.json(result, { status: 502 });
    }
    return NextResponse.json(result, { status: 200 });
  } catch {
    return NextResponse.json(
      { error: "Failed to process voice memo" },
      { status: 500 }
    );
  }
}
