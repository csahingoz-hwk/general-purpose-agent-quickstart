/**
 * Browser entry for the Phase 1 preview harness. Renders the REAL html
 * artifact viewer (components/chat/html-artifact-view.tsx → HtmlSandboxFrame)
 * with page content injected by Playwright. No app routes, no auth, no DB.
 */
import { createRoot } from "react-dom/client";
import { HtmlArtifactView } from "@/components/chat/html-artifact-view";

declare global {
  interface Window {
    __HARNESS__?: { html: string; title: string };
  }
}

const cfg = window.__HARNESS__ ?? { html: "<p>empty</p>", title: "empty" };
const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <div
        className="border-border border-b px-4 py-2 font-semibold text-sm"
        id="app-shell"
      >
        Assistant (harness app shell)
      </div>
      <div className="min-h-0 flex-1">
        <HtmlArtifactView content={cfg.html} status="idle" title={cfg.title} />
      </div>
    </div>
  );
}
