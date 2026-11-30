"use client";

import {
  CodeIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  MaximizeIcon,
  XIcon,
} from "lucide-react";
import { type Dispatch, type SetStateAction, useEffect, useState } from "react";
import { useUiLocale } from "@/hooks/use-ui-locale";
import { htmlArtifactFilename } from "@/lib/artifacts/html";
import { cn } from "@/lib/utils";
import { HtmlSandboxFrame } from "./html-sandbox-frame";

type HtmlMetadata = { view: "preview" | "code"; fullscreen: boolean };

/**
 * Saves the exact stored string as a standalone `.html` file. A Blob built from
 * the string is UTF-8 encoded, so the file's bytes (and SHA-256) equal the
 * stored document content. Works in iPhone Safari (iOS 13+).
 */
export function downloadHtml(content: string, title: string) {
  const blob = new Blob([content], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = htmlArtifactFilename(title);
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const buttonClass =
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium transition-colors hover:bg-muted motion-reduce:transition-none";

export function HtmlArtifactView({
  title,
  content,
  status,
  metadata,
  setMetadata,
}: {
  title: string;
  content: string;
  status: "streaming" | "idle";
  metadata?: HtmlMetadata;
  setMetadata?: Dispatch<SetStateAction<HtmlMetadata>>;
  // Other ArtifactContent props are accepted and ignored.
  [key: string]: unknown;
}) {
  const { copy } = useUiLocale();
  const [localMeta, setLocalMeta] = useState<HtmlMetadata>({
    view: "preview",
    fullscreen: false,
  });
  const meta = metadata ?? localMeta;
  const setMeta = setMetadata ?? setLocalMeta;
  const [copied, setCopied] = useState(false);
  const streaming = status === "streaming";
  const showCode = streaming || meta.view === "code";

  useEffect(() => {
    if (!meta.fullscreen) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMeta((m) => ({ ...m, fullscreen: false }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [meta.fullscreen, setMeta]);

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div
      className="flex size-full min-h-[60dvh] flex-col"
      data-testid="html-artifact"
    >
      <div className="flex flex-wrap items-center gap-2 border-border border-b px-3 py-2">
        <div
          aria-label={copy.htmlViewPreview}
          className="inline-flex rounded-lg border border-border p-0.5"
          role="tablist"
        >
          <button
            aria-selected={!showCode}
            className={cn(
              "inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium",
              !showCode && "bg-muted"
            )}
            data-testid="html-view-preview"
            disabled={streaming}
            onClick={() => setMeta((m) => ({ ...m, view: "preview" }))}
            role="tab"
            type="button"
          >
            <EyeIcon className="size-3.5" />
            {copy.htmlViewPreview}
          </button>
          <button
            aria-selected={showCode}
            className={cn(
              "inline-flex min-h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium",
              showCode && "bg-muted"
            )}
            data-testid="html-view-code"
            onClick={() => setMeta((m) => ({ ...m, view: "code" }))}
            role="tab"
            type="button"
          >
            <CodeIcon className="size-3.5" />
            {copy.htmlViewCode}
          </button>
        </div>
        {streaming && (
          <span className="text-muted-foreground text-xs">
            {copy.htmlGenerating}
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <button
            className={buttonClass}
            data-testid="html-fullscreen"
            disabled={streaming || !content}
            onClick={() => setMeta((m) => ({ ...m, fullscreen: true }))}
            type="button"
          >
            <MaximizeIcon className="size-3.5" />
            {copy.htmlFullScreen}
          </button>
          <button
            className={buttonClass}
            data-testid="html-download"
            disabled={streaming || !content}
            onClick={() => downloadHtml(content, title)}
            type="button"
          >
            <DownloadIcon className="size-3.5" />
            {copy.htmlDownload}
          </button>
          <button
            className={buttonClass}
            data-testid="html-copy"
            disabled={!content}
            onClick={onCopy}
            type="button"
          >
            <CopyIcon className="size-3.5" />
            {copied ? copy.htmlCopied : copy.htmlCopy}
          </button>
        </div>
      </div>

      <div className="relative min-h-0 flex-1">
        {showCode ? (
          <pre
            className="absolute inset-0 overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-xs leading-relaxed"
            data-testid="html-code"
          >
            {content}
          </pre>
        ) : (
          <HtmlSandboxFrame
            className="absolute inset-0"
            html={content}
            title={`${copy.htmlFrameTitle}: ${title}`}
          />
        )}
      </div>

      {meta.fullscreen && !streaming && (
        <div
          aria-label={title}
          aria-modal="true"
          className="fixed inset-0 z-[100] flex flex-col bg-background"
          data-testid="html-fullscreen-overlay"
          role="dialog"
        >
          <div className="flex items-center gap-2 border-border border-b px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
            <span className="truncate font-medium text-sm">{title}</span>
            <button
              className={cn(buttonClass, "ml-auto")}
              data-testid="html-fullscreen-close"
              onClick={() => setMeta((m) => ({ ...m, fullscreen: false }))}
              type="button"
            >
              <XIcon className="size-3.5" />
              {copy.htmlExitFullScreen}
            </button>
          </div>
          <div className="relative min-h-0 flex-1">
            <HtmlSandboxFrame
              className="absolute inset-0"
              html={content}
              title={`${copy.htmlFrameTitle}: ${title}`}
            />
          </div>
        </div>
      )}
    </div>
  );
}
