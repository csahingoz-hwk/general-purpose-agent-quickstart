import type { LanguageModel, UIMessageStreamWriter } from "ai";
import { streamText } from "ai";
import { artifactSettings } from "@/lib/ai/artifact-settings";
import { htmlPrompt, updateDocumentPrompt } from "@/lib/ai/prompts";
import {
  createFenceStripper,
  isCompleteHtmlDocument,
  sanitizeSandboxedHtmlDocument,
} from "@/lib/artifacts/html";
import type { ChatMessage } from "@/lib/types";

export type HtmlGenerationResult = {
  content: string;
  finishReason: string | undefined;
  durationMs: number;
  firstChunkMs: number | null;
};

/**
 * Streams a standalone HTML page straight from the model into the document
 * (`data-htmlDelta`), never through a tool-call argument. Used by the `html`
 * document handler and by the Phase 1 acceptance script (with the same model
 * call, settings and post-processing; only the DB save differs).
 */
export async function streamHtmlDocument(opts: {
  model: LanguageModel;
  title: string;
  brief?: string;
  /** Present on updates: the current page to rewrite. */
  existingContent?: string | null;
  dataStream?: Pick<UIMessageStreamWriter<ChatMessage>, "write">;
  abortSignal?: AbortSignal;
  onDelta?: (delta: string) => void;
}): Promise<HtmlGenerationResult> {
  const started = Date.now();
  let firstChunkMs: number | null = null;
  const isUpdate = typeof opts.existingContent === "string";
  const instructions = isUpdate
    ? `${htmlPrompt}\n\n${updateDocumentPrompt(opts.existingContent ?? "", "html")}`
    : htmlPrompt;
  const prompt = isUpdate
    ? (opts.brief ?? opts.title)
    : [
        `Page title: ${opts.title}`,
        opts.brief?.trim()
          ? `What the user asked for:\n${opts.brief.trim()}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

  const { stream } = streamText({
    model: opts.model,
    ...artifactSettings(instructions, prompt, opts.abortSignal, "html"),
  });

  const stripper = createFenceStripper();
  let raw = "";
  let finishReason: string | undefined;
  const emit = (text: string) => {
    if (!text) {
      return;
    }
    raw += text;
    opts.onDelta?.(text);
    opts.dataStream?.write({
      type: "data-htmlDelta",
      data: text,
      transient: true,
    });
  };

  for await (const part of stream) {
    if (part.type === "error") {
      throw part.error;
    }
    if (part.type === "abort") {
      throw new Error("Artifact generation interrupted");
    }
    if (part.type === "finish") {
      finishReason = part.finishReason;
    }
    if (part.type === "text-delta" && part.text) {
      if (firstChunkMs === null) {
        firstChunkMs = Date.now() - started;
      }
      emit(stripper.push(part.text));
    }
  }
  emit(stripper.end());

  if (finishReason === "length") {
    throw Object.assign(new Error("reply_truncated"), {
      code: "finish_length",
    });
  }
  const content = sanitizeSandboxedHtmlDocument(raw.trim());
  if (!content) {
    throw new Error("Empty artifact response");
  }
  if (!isCompleteHtmlDocument(content)) {
    // A page that stops before </html> is broken; say so instead of saving it.
    throw Object.assign(new Error("reply_truncated"), {
      code: "html_incomplete",
    });
  }
  return {
    content,
    finishReason,
    durationMs: Date.now() - started,
    firstChunkMs,
  };
}
