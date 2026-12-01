/**
 * Phase 3 screenshots: model picker (open, effort menu) and Setup hub, in
 * English and Turkish, desktop (1280 px) and iPhone width (390 px).
 *
 *   pnpm exec tsx scripts/acceptance/phase3-screens.ts
 *
 * Bundles scripts/acceptance/harness/phase3-entry.tsx (the REAL components)
 * with esbuild and the app's Tailwind CSS, serves it from a throwaway local
 * server, and drives it with Playwright. No app routes, auth, database or
 * deployment. Output: scripts/acceptance/out/phase3/*.png + checks.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { chromium } from "@playwright/test";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "scripts", "acceptance", "out", "phase3");

async function buildBundle(): Promise<string> {
  const fromHere = createRequire(import.meta.url);
  const req = createRequire(fromHere.resolve("tsx"));
  const esbuild = req("esbuild") as {
    build: (opts: Record<string, unknown>) => Promise<{
      outputFiles: { text: string }[];
    }>;
  };
  const result = await esbuild.build({
    entryPoints: [
      path.join(ROOT, "scripts/acceptance/harness/phase3-entry.tsx"),
    ],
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

async function main() {
  mkdirSync(OUT, { recursive: true });
  const [js, css] = await Promise.all([buildBundle(), buildCss()]);
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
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
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"><title>phase3</title></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>`
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  const browser = await chromium.launch();
  const checks: Record<string, unknown>[] = [];
  try {
    for (const locale of ["en", "tr"] as const) {
      for (const vp of [
        { name: "desktop", width: 1280, height: 860, mobile: false },
        { name: "390", width: 390, height: 844, mobile: true },
      ]) {
        for (const view of ["picker", "setup"] as const) {
          const context = await browser.newContext({
            viewport: { width: vp.width, height: vp.height },
            deviceScaleFactor: 2,
            isMobile: vp.mobile,
            hasTouch: vp.mobile,
            locale: locale === "tr" ? "tr-TR" : "en-GB",
          });
          await context.addInitScript(
            ({ l, v }) => {
              window.localStorage.setItem("assistant-ui-locale", l);
              (window as unknown as { __P3__: unknown }).__P3__ = { view: v };
            },
            { l: locale, v: view }
          );
          const page = await context.newPage();
          const errors: string[] = [];
          page.on("pageerror", (e) => errors.push(e.message));
          await page.goto(base);
          const prefix = `${view}-${locale}-${vp.name}`;
          if (view === "picker") {
            await page.getByTestId("model-selector").click();
            await page.getByTestId("model-group-mac").waitFor();
            await page.waitForTimeout(300);
            await page.screenshot({
              path: path.join(OUT, `${prefix}-open.png`),
            });
            const opusText = await page
              .getByTestId("model-option-claude-opus-5.5")
              .innerText();
            const opusDisabled = await page
              .getByTestId("model-option-claude-opus-5.5")
              .getAttribute("data-disabled");
            const connectHref = await page
              .getByTestId("model-connect-claude-opus-5.5")
              .getAttribute("href");
            const groups = await page
              .locator("[cmdk-group-heading]")
              .allInnerTexts();
            const fallbackNote = await page
              .getByTestId("model-fallback-note")
              .innerText();
            await page.keyboard.press("Escape");
            await page.getByTestId("effort-selector").click();
            await page.getByTestId("effort-option-xhigh").waitFor();
            await page.waitForTimeout(200);
            await page.screenshot({
              path: path.join(OUT, `${prefix}-effort.png`),
            });
            await page.getByTestId("effort-option-xhigh").click();
            const effortLabel = await page
              .getByTestId("effort-selector")
              .innerText();
            checks.push({
              shot: prefix,
              groups,
              opusText,
              opusDisabled,
              connectHref,
              fallbackNote,
              effortAfterPick: effortLabel,
              errors,
            });
          } else {
            await page.getByTestId("setup-section-usage").waitFor();
            await page.screenshot({
              path: path.join(OUT, `${prefix}.png`),
              fullPage: true,
            });
            const sectionsText = await page.locator("h2").allInnerTexts();
            const firecrawl = await page
              .getByTestId("setup-row-firecrawl")
              .innerText();
            const spend = await page
              .getByTestId("setup-row-gcp_spend")
              .innerText();
            const overflow = await page.evaluate(
              () =>
                document.documentElement.scrollWidth >
                document.documentElement.clientWidth
            );
            checks.push({
              shot: prefix,
              sections: sectionsText,
              firecrawl,
              spend,
              horizontalOverflow: overflow,
              errors,
            });
          }
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    server.close();
  }
  writeFileSync(
    path.join(OUT, "checks.json"),
    `${JSON.stringify(checks, null, 2)}\n`
  );
  console.log(JSON.stringify(checks, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
