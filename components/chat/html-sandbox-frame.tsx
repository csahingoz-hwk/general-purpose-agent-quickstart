"use client";

import {
  HTML_ARTIFACT_REFERRER_POLICY,
  HTML_ARTIFACT_SANDBOX,
} from "@/lib/artifacts/html";
import { cn } from "@/lib/utils";

/**
 * The only place an HTML artifact is rendered. `sandbox="allow-scripts"`
 * without `allow-same-origin` gives the page an opaque origin: it cannot read
 * the app's cookies or storage, cannot call the app's API with credentials,
 * and cannot navigate the top window. `allow=""` turns off camera, mic,
 * geolocation and similar features.
 */
export function HtmlSandboxFrame({
  html,
  title,
  className,
  interactive = true,
}: {
  html: string;
  title: string;
  className?: string;
  interactive?: boolean;
}) {
  return (
    <iframe
      allow=""
      className={cn(
        "size-full border-0 bg-white",
        !interactive && "pointer-events-none",
        className
      )}
      data-testid="html-artifact-frame"
      referrerPolicy={HTML_ARTIFACT_REFERRER_POLICY}
      sandbox={HTML_ARTIFACT_SANDBOX}
      srcDoc={html}
      tabIndex={interactive ? 0 : -1}
      title={title}
    />
  );
}
