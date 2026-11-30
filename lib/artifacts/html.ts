/**
 * Shared helpers for the `html` artifact kind (server handler, client viewer,
 * inline preview and the acceptance harness all use the same values).
 */

/**
 * Sandbox for every HTML artifact preview: scripts run, but the frame gets an
 * opaque origin (no `allow-same-origin`), so it cannot read the app's cookies,
 * storage or call its API with credentials; and without
 * `allow-top-navigation*` / `allow-popups` it cannot navigate the app window.
 */
export const HTML_ARTIFACT_SANDBOX = "allow-scripts";

/**
 * Strips any script patterns attempting top-frame navigation (`window.top.location`,
 * `parent.location`, `<base target="_top">`) so generated HTML pages stay strictly
 * inside their opaque sandboxed iframe. Defence in depth: the sandbox itself
 * already blocks top navigation.
 */
export function sanitizeSandboxedHtmlDocument(html: string): string {
  return html
    .replace(/<base\b[^>]*target\s*=\s*["']?_top["']?[^>]*>/gi, "")
    .replace(
      /\b(?:window\.top|top|parent)\s*\.\s*location(?:\s*\.\s*(?:href|assign|replace))?\b/gi,
      "/* sandbox-blocked-top-nav */ void 0"
    );
}

/** Strict CSP-free referrer setting for the preview frame. */
export const HTML_ARTIFACT_REFERRER_POLICY = "no-referrer";

/**
 * Removes a Markdown code fence the model may wrap around the page, while
 * streaming. It holds back only the few characters that could still turn out
 * to be the opening or closing fence, so the page streams almost live.
 */
export function createFenceStripper() {
  let head = "";
  let headDone = false;
  let tail = "";
  const HOLD = 8;

  const pushBody = (text: string): string => {
    tail += text;
    if (tail.length <= HOLD) {
      return "";
    }
    const out = tail.slice(0, tail.length - HOLD);
    tail = tail.slice(tail.length - HOLD);
    return out;
  };

  return {
    push(delta: string): string {
      if (headDone) {
        return pushBody(delta);
      }
      head += delta;
      const trimmed = head.trimStart();
      if (trimmed.length < 3 && !trimmed.includes("<")) {
        return "";
      }
      if (trimmed.startsWith("```")) {
        const nl = trimmed.indexOf("\n");
        if (nl === -1) {
          return ""; // still reading the ```html line
        }
        headDone = true;
        return pushBody(trimmed.slice(nl + 1));
      }
      headDone = true;
      return pushBody(trimmed);
    },
    end(): string {
      if (!headDone) {
        const trimmed = head.trimStart();
        headDone = true;
        tail += trimmed.startsWith("```") ? "" : trimmed;
      }
      const out = tail.replace(/\n?```\s*$/, "");
      tail = "";
      return out;
    },
  };
}

/** Whole-string version of the fence stripper. */
export function stripHtmlFences(raw: string): string {
  const s = createFenceStripper();
  return s.push(raw) + s.end();
}

/** Safe download filename for a page title, always ending in `.html`. */
export function htmlArtifactFilename(title: string): string {
  const base =
    title
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/ı/g, "i")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "page";
  return `${base}.html`;
}

/** True when the text looks like a complete standalone HTML document. */
export function isCompleteHtmlDocument(html: string): boolean {
  return /<html[\s>]/i.test(html) && /<\/html>\s*$/i.test(html.trim());
}
