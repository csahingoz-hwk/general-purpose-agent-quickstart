import { getLanguageModel } from "@/lib/ai/providers";
import { createDocumentHandler } from "@/lib/artifacts/server";
import { streamHtmlDocument } from "./generate";

/** `html` documents: a standalone page streamed into the document, with versions. */
export const htmlDocumentHandler = createDocumentHandler<"html">({
  kind: "html",
  onCreateDocument: async ({
    title,
    brief,
    dataStream,
    modelId,
    abortSignal,
  }) => {
    const { content } = await streamHtmlDocument({
      model: getLanguageModel(modelId),
      title,
      brief,
      dataStream,
      abortSignal,
    });
    return content;
  },
  onUpdateDocument: async ({
    document,
    description,
    dataStream,
    modelId,
    abortSignal,
  }) => {
    const { content } = await streamHtmlDocument({
      model: getLanguageModel(modelId),
      title: document.title,
      brief: description,
      existingContent: document.content ?? "",
      dataStream,
      abortSignal,
    });
    return content;
  },
});
