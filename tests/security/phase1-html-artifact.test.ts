import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ARTIFACT_OUTPUT_ALLOWANCE } from "../../lib/ai/artifact-settings";
import {
  hasHtmlPageDocumentIntent,
  selectToolsWithRanking,
} from "../../lib/ai/context/select-tools";
import {
  createFenceStripper,
  HTML_ARTIFACT_SANDBOX,
  htmlArtifactFilename,
  isCompleteHtmlDocument,
  sanitizeSandboxedHtmlDocument,
  stripHtmlFences,
} from "../../lib/artifacts/html";
import type { ChatMessage } from "../../lib/types";

const page = '<!doctype html>\n<html lang="en"><body><p>Hi</p></body></html>';

test("fence stripper removes ```html fences even when split across deltas", () => {
  const fenced = `\`\`\`html\n${page}\n\`\`\``;
  for (const size of [1, 2, 3, 5, 7, 64]) {
    const s = createFenceStripper();
    let out = "";
    for (let i = 0; i < fenced.length; i += size) {
      out += s.push(fenced.slice(i, i + size));
    }
    out += s.end();
    assert.equal(out, page, `chunk size ${size}`);
  }
  assert.equal(stripHtmlFences(page), page);
  assert.equal(stripHtmlFences(`  ${page}`), page);
});

test("html helpers: completeness, filename, sandbox, top-nav scrub", () => {
  assert.equal(isCompleteHtmlDocument(page), true);
  assert.equal(isCompleteHtmlDocument(page.slice(0, -7)), false);
  assert.equal(
    htmlArtifactFilename("Fırın Ekmek & Co."),
    "firin-ekmek-co.html"
  );
  assert.equal(htmlArtifactFilename("!!!"), "page.html");
  // No same-origin, no top navigation, no popups.
  assert.equal(HTML_ARTIFACT_SANDBOX, "allow-scripts");
  assert.match(
    sanitizeSandboxedHtmlDocument("<script>top.location.href='x'</script>"),
    /sandbox-blocked-top-nav/
  );
});

test("the preview frame uses exactly the shared sandbox (no allow-same-origin)", () => {
  const src = readFileSync(
    "components/chat/html-sandbox-frame.tsx",
    "utf8"
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(src, /sandbox=\{HTML_ARTIFACT_SANDBOX\}/);
  assert.doesNotMatch(
    src,
    /allow-same-origin|allow-top-navigation|allow-popups/
  );
  const view = readFileSync("components/chat/html-artifact-view.tsx", "utf8");
  assert.doesNotMatch(view, /<iframe/, "only HtmlSandboxFrame renders pages");
});

test("per-kind artifact allowance: html and code are large", () => {
  assert.ok(ARTIFACT_OUTPUT_ALLOWANCE.html >= 32_768);
  assert.ok(ARTIFACT_OUTPUT_ALLOWANCE.code >= 32_768);
  assert.ok(
    ARTIFACT_OUTPUT_ALLOWANCE.suggestions < ARTIFACT_OUTPUT_ALLOWANCE.text
  );
});

const user = (text: string): ChatMessage => ({
  id: crypto.randomUUID(),
  role: "user",
  parts: [{ type: "text", text }],
});

test("page requests route to createDocument (html); data dashboards stay on the dashboard tool", () => {
  for (const prompt of [
    "Build a single-file landing page for a fictional bakery: hero, three feature cards, pricing table, FAQ accordion, dark-mode toggle.",
    "Make me a landing page as HTML for my yoga studio",
    "Hayali bir fırın için tek dosyalık bir açılış sayfası oluştur: kahraman bölümü, SSS akordeonu.",
  ]) {
    assert.equal(hasHtmlPageDocumentIntent(prompt), true, prompt);
    const selected = selectToolsWithRanking([user(prompt)], true, true);
    assert.ok(
      selected.intentMatchedTools.includes("createDocument"),
      `${prompt} -> ${selected.intentMatchedTools.join(",")}`
    );
    assert.ok(
      !selected.intentMatchedTools.includes("buildHtmlPageOrDashboard")
    );
  }
  const dash = "Build an interactive revenue dashboard with ECharts";
  assert.equal(hasHtmlPageDocumentIntent(dash), false);
  assert.ok(
    selectToolsWithRanking(
      [user(dash)],
      true,
      true
    ).intentMatchedTools.includes("buildHtmlPageOrDashboard")
  );
});

test("A1.8 hardening: the proxy refuses API calls from an opaque (sandboxed) origin", async () => {
  const { isOpaqueOriginApiRequest } = await import(
    "../../lib/security/opaque-origin"
  );
  assert.equal(isOpaqueOriginApiRequest("/api/history", "null"), true);
  assert.equal(isOpaqueOriginApiRequest("/api/chat", " NULL "), true);
  assert.equal(isOpaqueOriginApiRequest("/demo/api/chat", "null"), true);
  assert.equal(
    isOpaqueOriginApiRequest("/api/chat", "https://app.example"),
    false
  );
  assert.equal(isOpaqueOriginApiRequest("/api/chat", null), false);
  assert.equal(isOpaqueOriginApiRequest("/chat/123", "null"), false);

  const { NextRequest } = await import("next/server");
  const { proxy } = await import("../../proxy");
  for (const method of ["GET", "POST"]) {
    const res = await proxy(
      new NextRequest("http://localhost/api/history", {
        method,
        headers: { origin: "null", cookie: "session=x" },
      })
    );
    assert.equal(res?.status, 403, method);
  }
});
