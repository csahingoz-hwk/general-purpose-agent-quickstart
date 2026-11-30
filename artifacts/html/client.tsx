import { Artifact } from "@/components/chat/create-artifact";
import { HtmlArtifactView } from "@/components/chat/html-artifact-view";
import { RedoIcon, UndoIcon } from "@/components/chat/icons";

export type HtmlArtifactMetadata = {
  view: "preview" | "code";
  fullscreen: boolean;
};

export const htmlArtifact = new Artifact<"html", HtmlArtifactMetadata>({
  kind: "html",
  description:
    "Standalone HTML pages, previewed in a sandboxed frame with code view, full screen, download and copy.",
  initialize: ({ setMetadata }) => {
    setMetadata({ view: "preview", fullscreen: false });
  },
  onStreamPart: ({ streamPart, setArtifact }) => {
    if (streamPart.type === "data-htmlDelta") {
      setArtifact((draft) => ({
        ...draft,
        content: draft.content + streamPart.data,
        isVisible: draft.isVisible || draft.content.length > 200,
        status: "streaming",
      }));
    }
  },
  content: HtmlArtifactView,
  actions: [
    {
      icon: <UndoIcon size={18} />,
      description: "View previous version",
      onClick: ({ handleVersionChange }) => {
        handleVersionChange("prev");
      },
      isDisabled: ({ currentVersionIndex }) => currentVersionIndex === 0,
    },
    {
      icon: <RedoIcon size={18} />,
      description: "View next version",
      onClick: ({ handleVersionChange }) => {
        handleVersionChange("next");
      },
      isDisabled: ({ isCurrentVersion }) => isCurrentVersion,
    },
  ],
  toolbar: [],
});
