import type { UIMessageStreamWriter } from "ai";
import { createDocumentHandler } from "@/lib/artifacts/server";
import { generateImageWithImagen } from "@/lib/media/media-studio";
import type { ChatMessage } from "@/lib/types";

async function generateImageContent(opts: {
  userId: string | undefined;
  prompt: string;
  dataStream: UIMessageStreamWriter<ChatMessage>;
}): Promise<string> {
  if (!opts.userId) {
    throw new Error("image_requires_signed_in_user");
  }
  const res = await generateImageWithImagen({
    userId: opts.userId,
    prompt: opts.prompt.slice(0, 1600),
  });
  if (res.status !== "ok") {
    throw Object.assign(new Error(`image_${res.status}`), {
      code: res.status,
    });
  }
  opts.dataStream.write({
    type: "data-imageDelta",
    data: res.base64Png,
    transient: true,
  });
  return res.base64Png;
}

/**
 * Registered handler for the `image` document kind the database already
 * allows: lets updateDocument regenerate an image document (with versions)
 * through the same Vertex Imagen path the media tool uses.
 */
export const imageDocumentHandler = createDocumentHandler<"image">({
  kind: "image",
  onCreateDocument: ({ title, brief, dataStream, session }) =>
    generateImageContent({
      userId: session?.user?.id,
      prompt: brief?.trim() || title,
      dataStream,
    }),
  onUpdateDocument: ({ document, description, dataStream, session }) =>
    generateImageContent({
      userId: session?.user?.id,
      prompt: `${document.title}. ${description}`,
      dataStream,
    }),
});
