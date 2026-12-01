import { tool, type UIMessageStreamWriter } from "ai";
import { z } from "zod";
import { streamGeneratedImageToArtifact } from "@/artifacts/image/server";
import type { UsageLedger } from "@/lib/ai/routing/ledger";
import type { PrivateFileStore } from "@/lib/files/store";
import { generateImage, generateVideo } from "@/lib/media/media-studio";
import type { BackgroundTaskStore } from "@/lib/tasks/runner";
import type { ChatMessage } from "@/lib/types";
import type { SecretVaultStore } from "@/lib/vault/secret-vault";

export type MediaPreviewPayload =
  | {
      status: "ok";
      kind: "image";
      title: string;
      prompt: string;
      fileUrl: string;
      model: string;
      reservedUsd: number;
    }
  | {
      status: "queued";
      kind: "video";
      title: string;
      prompt: string;
      taskId: string;
      model: string;
      reservedUsd: number;
    }
  | {
      status:
        | "blocked_data_boundary"
        | "setup_required"
        | "spend_cap_exceeded"
        | "blocked_untrusted_context"
        | "error";
      kind: "image" | "video";
      title: string;
      message: string;
    };

export function createMediaTools(opts: {
  userId: string;
  ledger?: UsageLedger;
  dataStream?: UIMessageStreamWriter<ChatMessage>;
  hasUntrustedContext?: boolean;
  vaultStore?: SecretVaultStore;
  fileStore?: PrivateFileStore;
  taskStore?: BackgroundTaskStore;
  signingSecret?: string;
  fetchImpl?: typeof fetch;
  /** Runs the video job after the response (Next.js `after`). */
  background?: (work: () => Promise<void>) => void;
}) {
  const generateImageAsset = tool({
    description:
      "Generate an image with the Gemini image models (Nano Banana 2.1 by default; quality 'studio' for 4K / layouts / text-heavy posters, 'fast' for quick drafts). Opens the image artifact viewer.",
    inputSchema: z.object({
      title: z
        .string()
        .min(2)
        .max(100)
        .describe("Short title for the generated image artifact"),
      prompt: z.string().min(3).max(1600).describe("Detailed visual prompt"),
      aspectRatio: z.enum(["1:1", "16:9", "9:16", "4:3"]).optional(),
      quality: z
        .enum(["default", "studio", "fast"])
        .optional()
        .describe(
          "studio = Gemini 3 Pro Image (4K, layouts); fast = 3.1 Flash Lite Image; default = Nano Banana 2.1"
        ),
    }),
    execute: async ({
      title,
      prompt,
      aspectRatio,
      quality,
    }): Promise<MediaPreviewPayload> => {
      const res = await generateImage({
        userId: opts.userId,
        prompt,
        aspectRatio,
        quality,
        imageSize: quality === "studio" ? "4K" : undefined,
        ledger: opts.ledger,
        vaultStore: opts.vaultStore,
        fileStore: opts.fileStore,
        signingSecret: opts.signingSecret,
        fetchImpl: opts.fetchImpl,
      });

      if (res.status !== "ok") {
        return {
          status: res.status,
          kind: "image",
          title,
          message: res.message,
        };
      }

      if (opts.dataStream) {
        streamGeneratedImageToArtifact({
          dataStream: opts.dataStream,
          id: res.fileId,
          title,
          base64Png: res.base64Png,
        });
      }

      return {
        status: "ok",
        kind: "image",
        title,
        prompt: res.prompt,
        fileUrl: res.fileUrl,
        model: res.model,
        reservedUsd: res.reservedUsd,
      };
    },
  });

  const generateVideoClip = tool({
    description:
      "Queue a short (about 4-second) video clip with Gemini Omni (Veo 3.1 Fast as fallback). Requires owner approval; the clip arrives as a task result.",
    inputSchema: z.object({
      title: z
        .string()
        .min(2)
        .max(100)
        .describe("Short title for the video clip"),
      prompt: z
        .string()
        .min(3)
        .max(1600)
        .describe("Scene and motion description"),
      aspectRatio: z.enum(["16:9", "9:16"]).optional(),
    }),
    needsApproval: true,
    execute: async ({
      title,
      prompt,
      aspectRatio,
    }): Promise<MediaPreviewPayload> => {
      const res = await generateVideo({
        userId: opts.userId,
        prompt,
        aspectRatio,
        ledger: opts.ledger,
        vaultStore: opts.vaultStore,
        taskStore: opts.taskStore,
        fileStore: opts.fileStore,
        signingSecret: opts.signingSecret,
        fetchImpl: opts.fetchImpl,
        background: opts.background,
      });

      if (res.status !== "queued") {
        return {
          status: res.status,
          kind: "video",
          title,
          message: res.message,
        };
      }

      return {
        status: "queued",
        kind: "video",
        title,
        prompt: res.prompt,
        taskId: res.task.id,
        model: res.model,
        reservedUsd: res.reservedUsd,
      };
    },
  });

  return {
    generateImageAsset,
    generateVideoClip,
  };
}
