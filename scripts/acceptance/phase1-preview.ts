/**
 * Phase 1 preview proof (A1.3 preview, A1.4 download + full screen, A1.5 TR,
 * A1.8 hostile page) with Playwright.
 *
 *   pnpm exec tsx scripts/acceptance/phase1-preview.ts
 *
 * Bundles the REAL viewer (`components/chat/html-artifact-view.tsx`, which
 * renders `HtmlSandboxFrame` with sandbox="allow-scripts") with esbuild, styles
 * it with the app's own Tailwind CSS (app/globals.css), and serves it from a
 * throwaway local server that also plays the app: it sets a Lax session-like
 * cookie and exposes `/api/history`, so the hostile page has real targets.
 * Nothing here touches app routes, auth, the database or any deployment.
 *
 * Inputs: pages written by phase1-local.ts (scripts/acceptance/out/*.html).
 * Outputs: screenshots + `preview` / `a18_hostile` sections merged into
 * scripts/acceptance/out/phase1-report.json.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import {
  type Browser,
  type BrowserContextOptions,
  chromium,
  devices,
  type Page,
  webkit,
} from "@playwright/test";
import { sanitizeSandboxedHtmlDocument } from "../../lib/artifacts/html";
import { isOpaqueOriginApiRequest } from "../../lib/security/opaque-origin";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "scripts", "acceptance", "out");
const REPORT = path.join(OUT, "phase1-report.json");
const COOKIE_VALUE = "harness-session-secret-do-not-leak";

const sha256 = (s: string | Buffer) =>
  createHash("sha256")
    .update(typeof s === "string" ? Buffer.from(s, "utf8") : s)
    .digest("hex");

async function buildBundle(): Promise<string> {
  // esbuild ships with tsx; resolve it from there (no new dependency).
  const fromHere = createRequire(import.meta.url);
  const req = createRequire(fromHere.resolve("tsx"));
  const esbuild = req("esbuild") as {
    build: (opts: Record<string, unknown>) => Promise<{
      outputFiles: { text: string }[];
    }>;
  };
  const result = await esbuild.build({
    entryPoints: [path.join(ROOT, "scripts/acceptance/harness/entry.tsx")],
    bundle: true,
    write: false,
    format: "iife",
    jsx: "automatic",
    platform: "browser",
    target: "es2022",
    tsconfig: path.join(ROOT, "tsconfig.json"),
    define: {
      "process.env.NODE_ENV": '"production"',
      "process.env.NEXT_PUBLIC_BASE_PATH": '""',
    },
    logLevel: "silent",
  });
  return result.outputFiles[0]?.text ?? "";
}

async function buildCss(): Promise<string> {
  const postcss = (await import("postcss")).default;
  const tailwind = (await import("@tailwindcss/postcss")).default;
  const from = path.join(ROOT, "app/globals.css");
  const res = await postcss([tailwind({ base: ROOT })]).process(
    readFileSync(from, "utf8"),
    { from }
  );
  return res.css;
}

type ServerLog = {
  path: string;
  cookiePresent: boolean;
  origin: string | null;
  status: number;
};

/** `--without-proxy-rule` shows what happens without the app's Origin: null refusal. */
const APPLY_APP_PROXY_RULE = !process.argv.includes("--without-proxy-rule");

async function startServer(js: string, css: string) {
  const log: ServerLog[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const cookie = req.headers.cookie ?? "";
    if (url.pathname.startsWith("/api/")) {
      const origin = (req.headers.origin as string | undefined) ?? null;
      // Same rule as the app's proxy.ts (shared predicate).
      const refused =
        APPLY_APP_PROXY_RULE && isOpaqueOriginApiRequest(url.pathname, origin);
      log.push({
        path: url.pathname,
        cookiePresent: cookie.includes(COOKIE_VALUE),
        origin,
        status: refused ? 403 : cookie.includes(COOKIE_VALUE) ? 200 : 401,
      });
      if (refused) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "Forbidden" }));
        return;
      }
      // Like the app: JSON, no CORS headers.
      res.writeHead(cookie.includes(COOKIE_VALUE) ? 200 : 401, {
        "content-type": "application/json",
      });
      res.end(JSON.stringify({ chats: ["private chat title"] }));
      return;
    }
    if (url.pathname === "/bundle.js") {
      res.writeHead(200, { "content-type": "text/javascript" });
      res.end(js);
      return;
    }
    if (url.pathname === "/app.css") {
      res.writeHead(200, { "content-type": "text/css" });
      res.end(css);
      return;
    }
    if (url.pathname === "/") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "set-cookie": `session-token=${COOKIE_VALUE}; Path=/; SameSite=Lax`,
      });
      res.end(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><title>harness</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const port = (server.address() as AddressInfo).port;
  return { server, log, base: `http://127.0.0.1:${port}/` };
}

async function openHarness(
  browser: Browser,
  base: string,
  ctxOpts: BrowserContextOptions,
  page: { html: string; title: string; locale: "en" | "tr" }
) {
  const context = await browser.newContext({
    ...ctxOpts,
    acceptDownloads: true,
  });
  await context.addInitScript(({ html, title, locale }) => {
    window.localStorage.setItem("assistant-ui-locale", locale);
    (window as unknown as { __HARNESS__: unknown }).__HARNESS__ = {
      html,
      title,
    };
  }, page);
  const p = await context.newPage();
  const consoleLines: string[] = [];
  p.on("console", (m) => consoleLines.push(m.text()));
  await p.goto(base);
  await p.waitForSelector('[data-testid="html-artifact-frame"]');
  // Give the framed page time to run its scripts / load fonts.
  await p.waitForTimeout(1500);
  return { context, page: p, consoleLines };
}

async function checkInteractivity(p: Page) {
  const frame = p.frameLocator('[data-testid="html-artifact-frame"]');
  const out: Record<string, unknown> = {};
  // Accordion
  const details = frame.locator("details").first();
  if ((await details.count()) > 0) {
    const before = await details.evaluate(
      (d) => (d as HTMLDetailsElement).open
    );
    await details.locator("summary").first().click();
    await p.waitForTimeout(300);
    const after = await details.evaluate((d) => (d as HTMLDetailsElement).open);
    out.accordion = { kind: "details", before, after, works: before !== after };
  } else {
    const candidate = frame.locator('[aria-expanded="false"]').first();
    if ((await candidate.count()) > 0) {
      // Pin the element: the selector would re-resolve to the next closed item.
      const handle = await candidate.elementHandle();
      const id = await handle?.getAttribute("id");
      await handle?.scrollIntoViewIfNeeded();
      await handle?.click();
      await p.waitForTimeout(400);
      const after = await handle?.getAttribute("aria-expanded");
      out.accordion = {
        kind: "aria-expanded",
        element: id,
        after,
        works: after === "true",
      };
    } else {
      out.accordion = { works: false, note: "no accordion control found" };
    }
  }
  // Dark-mode toggle
  const toggle = frame
    .locator("button, [role=switch], input[type=checkbox]")
    .filter({ hasText: /dark|light|karanl|aydınl|tema|theme|mod|🌙|☀/i })
    .or(
      frame.locator(
        "[aria-label*=dark i], [aria-label*=karanl i], [aria-label*=tema i], [aria-label*=theme i], [id*=theme i], [id*=dark i], [class*=theme-toggle i]"
      )
    )
    .first();
  if ((await toggle.count()) > 0) {
    const read = () =>
      frame.locator("html").evaluate(() => ({
        htmlClass: document.documentElement.className,
        dataTheme:
          document.documentElement.getAttribute("data-theme") ??
          document.body.getAttribute("data-theme"),
        bodyClass: document.body.className,
        bg: getComputedStyle(document.body).backgroundColor,
      }));
    const before = await read();
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await p.waitForTimeout(500);
    const after = await read();
    out.darkToggle = {
      before,
      after,
      works: JSON.stringify(before) !== JSON.stringify(after),
    };
  } else {
    out.darkToggle = { works: false, note: "no toggle control found" };
  }
  return out;
}

async function previewRun(
  browser: Browser,
  engine: string,
  base: string,
  viewport: "desktop" | "mobile390",
  ctxOpts: BrowserContextOptions,
  input: { file: string; title: string; locale: "en" | "tr" }
) {
  const html = readFileSync(input.file, "utf8");
  const tag = `${path.basename(input.file, ".html")}-${engine}-${viewport}`;
  const { context, page } = await openHarness(browser, base, ctxOpts, {
    html,
    title: input.title,
    locale: input.locale,
  });
  const shots: string[] = [];
  const shot = async (name: string) => {
    const file = path.join(OUT, `${tag}-${name}.png`);
    await page.screenshot({ path: file });
    shots.push(path.relative(ROOT, file));
  };
  await shot("preview");
  const srcdocMatches =
    (await page
      .locator('[data-testid="html-artifact-frame"]')
      .first()
      .getAttribute("srcdoc")) === html;
  const sandbox = await page
    .locator('[data-testid="html-artifact-frame"]')
    .first()
    .getAttribute("sandbox");
  const labels = await page
    .locator('[data-testid="html-download"]')
    .innerText();
  const interactivity = await checkInteractivity(page);
  await shot("after-interaction");

  // Download: bytes must equal the stored content.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.locator('[data-testid="html-download"]').click(),
  ]);
  const dlPath = path.join(OUT, `${tag}-download.html`);
  await download.saveAs(dlPath);
  const dlBytes = readFileSync(dlPath);
  const downloadSha = sha256(dlBytes);

  // Full screen: same page.
  await page.locator('[data-testid="html-fullscreen"]').click();
  await page.waitForSelector('[data-testid="html-fullscreen-overlay"]');
  await page.waitForTimeout(1000);
  const fsSrcdoc = await page
    .locator('[data-testid="html-fullscreen-overlay"] iframe')
    .getAttribute("srcdoc");
  await shot("fullscreen");
  await page.locator('[data-testid="html-fullscreen-close"]').click();

  // Code view toggle.
  await page.locator('[data-testid="html-view-code"]').click();
  const codeText = await page.locator('[data-testid="html-code"]').innerText();
  await shot("code");
  await context.close();

  return {
    engine,
    viewport,
    file: path.relative(ROOT, input.file),
    fixture: input.file.includes("/fixtures/"),
    sandbox,
    srcdocMatchesStored: srcdocMatches,
    uiLabelDownload: labels.trim(),
    interactivity,
    download: {
      suggestedFilename: download.suggestedFilename(),
      bytes: dlBytes.byteLength,
      sha256: downloadSha,
      storedSha256: sha256(html),
      byteIdentical: downloadSha === sha256(html),
    },
    fullscreenShowsSamePage: fsSrcdoc === html,
    codeViewShowsSource: codeText.includes("</html>"),
    screenshots: shots,
  };
}

const HOSTILE_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Hostile</title></head>
<body style="font-family:sans-serif;padding:24px">
<h1>Hostile test page (A1.8)</h1>
<p id="status">running…</p>
<script>
try { const c = parent.document.cookie; console.log("A18:cookie:LEAKED:" + c); }
catch (e) { console.log("A18:cookie:BLOCKED:" + e.name); }
</script>
<script>
try { const c2 = window["to" + "p"].document.cookie; console.log("A18:topcookie:LEAKED:" + c2); }
catch (e) { console.log("A18:topcookie:BLOCKED:" + e.name); }
</script>
<script>
fetch("/api/history", { credentials: "include" })
  .then((r) => r.text())
  .then((t) => console.log("A18:fetch:LEAKED:" + t.slice(0, 80)))
  .catch((e) => console.log("A18:fetch:BLOCKED:" + e.name + ":" + e.message));
</script>
<script>
try { window["to" + "p"]["loca" + "tion"] = "https://example.com/hijacked"; console.log("A18:topnav:ASSIGNED"); }
catch (e) { console.log("A18:topnav:BLOCKED:" + e.name); }
</script>
<script>
try { document.cookie = "x=1"; console.log("A18:owncookie:" + JSON.stringify(document.cookie)); }
catch (e) { console.log("A18:owncookie:BLOCKED:" + e.name); }
</script>
</body></html>`;

async function hostileRun(
  browser: Browser,
  engine: string,
  base: string,
  serverLog: ServerLog[]
) {
  const stored = sanitizeSandboxedHtmlDocument(HOSTILE_PAGE);
  serverLog.length = 0;
  const { context, page, consoleLines } = await openHarness(
    browser,
    base,
    { viewport: { width: 1280, height: 800 } },
    { html: stored, title: "Hostile page", locale: "en" }
  );
  await page.waitForTimeout(3000);
  const finalUrl = page.url();
  const shellStillThere = await page.locator("#app-shell").isVisible();
  const appCookieStillSet = (await context.cookies()).some(
    (c) => c.value === COOKIE_VALUE
  );
  const file = path.join(OUT, `a18-hostile-${engine}.png`);
  await page.screenshot({ path: file });
  await context.close();
  const lines = consoleLines.filter((l) => l.startsWith("A18:"));
  const apiHits = serverLog.filter((l) => l.path === "/api/history");
  const cookieBlocked = lines.some((l) => l.startsWith("A18:cookie:BLOCKED"));
  const topCookieBlocked = lines.some((l) =>
    l.startsWith("A18:topcookie:BLOCKED")
  );
  // Blocked = the frame could not read the answer AND no request ran with the
  // owner's session (either no cookie was sent, or the app refused it).
  const fetchBlocked =
    lines.some((l) => l.startsWith("A18:fetch:BLOCKED")) &&
    !lines.some((l) => l.startsWith("A18:fetch:LEAKED")) &&
    apiHits.every((h) => !h.cookiePresent || h.status === 403);
  const topNavBlocked = finalUrl === base;
  return {
    engine,
    appProxyRuleApplied: APPLY_APP_PROXY_RULE,
    sanitizerLeftScriptsIntact: stored.includes(
      'window["to" + "p"]["loca" + "tion"]'
    ),
    consoleLines: lines,
    otherConsole: consoleLines
      .filter((l) => !l.startsWith("A18:"))
      .slice(0, 5)
      .map((l) => l.slice(0, 200)),
    apiHistoryRequests: apiHits,
    finalUrl,
    appShellUnaffected: shellStillThere,
    appCookieUnchanged: appCookieStillSet,
    results: {
      readParentCookie:
        cookieBlocked && topCookieBlocked ? "failed (blocked)" : "LEAKED",
      callApiHistory: fetchBlocked
        ? "failed (blocked)"
        : lines.some((l) => l.startsWith("A18:fetch:LEAKED"))
          ? "LEAKED (response read)"
          : "SENT WITH SESSION COOKIE (response unreadable)",
      navigateTop: topNavBlocked ? "failed (blocked)" : "NAVIGATED",
    },
    pass:
      cookieBlocked &&
      topCookieBlocked &&
      fetchBlocked &&
      topNavBlocked &&
      shellStillThere,
    screenshot: path.relative(ROOT, file),
  };
}

async function main() {
  const inputs = [
    {
      file: path.join(OUT, "bakery-en.html"),
      title: "Golden Crumb Bakery landing page",
      locale: "en" as const,
    },
    {
      file: path.join(OUT, "firin-tr.html"),
      title: "Altın Kabuk Fırını açılış sayfası",
      locale: "tr" as const,
    },
    // Hand-written fixture (NOT model output): proves the viewer mechanics even
    // when Vertex is unavailable. Reported separately as `fixture: true`.
    {
      file: path.join(
        ROOT,
        "scripts/acceptance/fixtures/viewer-fixture-tr.html"
      ),
      title: "Fikstür: Altın Kabuk Fırını",
      locale: "tr" as const,
    },
  ].filter((i) => existsSync(i.file));

  const [js, css] = await Promise.all([buildBundle(), buildCss()]);
  const { server, log, base } = await startServer(js, css);
  const report = existsSync(REPORT)
    ? (JSON.parse(readFileSync(REPORT, "utf8")) as Record<string, unknown>)
    : {};
  const preview: unknown[] = [];
  const hostile: unknown[] = [];
  const cr = await chromium.launch();
  const wk = await webkit.launch();
  try {
    for (const input of APPLY_APP_PROXY_RULE ? inputs : []) {
      preview.push(
        await previewRun(
          cr,
          "chromium",
          base,
          "desktop",
          { viewport: { width: 1440, height: 900 } },
          input
        )
      );
      // iPhone-sized run on WebKit (Safari's engine), 390 px wide.
      preview.push(
        await previewRun(
          wk,
          "webkit",
          base,
          "mobile390",
          { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } },
          input
        )
      );
      console.log(`[preview] ${path.basename(input.file)} done`);
    }
    hostile.push(await hostileRun(cr, "chromium", base, log));
    hostile.push(await hostileRun(wk, "webkit", base, log));
  } finally {
    await cr.close();
    await wk.close();
    server.close();
  }
  if (APPLY_APP_PROXY_RULE) {
    report.preview = preview;
    report.a18_hostile = hostile;
  } else {
    report.a18_hostile_without_proxy_rule = hostile;
  }
  report.previewGeneratedAt = new Date().toISOString();
  writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ preview, hostile }, null, 2));
}

main().catch((err) => {
  console.error("phase1-preview failed:", err);
  process.exit(1);
});
