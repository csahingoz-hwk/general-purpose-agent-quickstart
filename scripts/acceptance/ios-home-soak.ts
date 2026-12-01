/**
 * iOS home soak: open `/` signed in and stay there, watching for client-side
 * runaways (render loops, polling storms, growing DOM/heap) that make iOS
 * Safari kill the tab ("A problem repeatedly occurred").
 *
 * Runs against a local `next start` (default http://localhost:3101) built
 * with the synthetic sdk7 env (see scripts/test-sdk7-integration.sh) and a
 * disposable Postgres on 127.0.0.1:55432. The owner has no chats (fresh
 * history) and no Google token in the vault, like a fresh preview branch.
 *
 *   node --import tsx scripts/acceptance/ios-home-soak.ts
 *
 * Env:
 *   SOAK_ORIGIN    default http://localhost:3101
 *   SOAK_SECONDS   default 60
 *   SOAK_BROWSERS  default "webkit,chromium"
 *   SOAK_LOCALES   default "en,tr"
 *   SOAK_MODES     default "safari,standalone" (standalone = Home Screen web
 *                  app: navigator.standalone, display-mode: standalone,
 *                  full-screen viewport without browser chrome)
 *   SOAK_LOADS     default 4 cold loads per run before the soak (catches
 *                  timing-dependent hydration failures)
 *   SOAK_DATASET   "empty" (default: fresh preview branch) or "realistic"
 *                  (60 chats with long/HTML messages, documents, pending
 *                  approvals, routines) seeded into the disposable DB
 *   SOAK_JSON      optional path for the raw report
 *
 * Exits non-zero when any run is unbounded.
 */
import { writeFileSync } from "node:fs";
import {
  type Browser,
  type BrowserContext,
  chromium,
  devices,
  type Page,
  webkit,
} from "@playwright/test";
import { encode } from "next-auth/jwt";
import postgres from "postgres";

const origin = process.env.SOAK_ORIGIN ?? "http://localhost:3101";
const seconds = Number(process.env.SOAK_SECONDS ?? 60);
const browsers = (process.env.SOAK_BROWSERS ?? "webkit,chromium")
  .split(",")
  .map((b) => b.trim())
  .filter(Boolean);
const locales = (process.env.SOAK_LOCALES ?? "en,tr")
  .split(",")
  .map((l) => l.trim())
  .filter(Boolean);
const modes = (process.env.SOAK_MODES ?? "safari,standalone")
  .split(",")
  .map((m) => m.trim())
  .filter(Boolean);
const coldLoads = Math.max(1, Number(process.env.SOAK_LOADS ?? 4));

// Synthetic values from scripts/test-sdk7-integration.sh only.
const userId = "97a9a7c5-e220-425d-9589-7e63b607ca75";
const secret = "synthetic-readiness-ui-secret-with-at-least-32-characters";

const dataset = process.env.SOAK_DATASET ?? "empty";
// Disposable sdk7 database only (scripts/test-sdk7-integration.sh).
const dbUrl =
  "postgres://postgres:synthetic-local-test-password@127.0.0.1:55432/sdk7_tests";

/** Reset the owner's rows, then optionally seed a lived-in account. */
async function seedDataset() {
  const sql = postgres(dbUrl, { onnotice: () => undefined });
  try {
    await sql`DELETE FROM "Approval" WHERE "userId" = ${userId}`;
    await sql`DELETE FROM "CronJob" WHERE "userId" = ${userId}`;
    await sql`DELETE FROM "Document" WHERE "userId" = ${userId}`;
    await sql`DELETE FROM "Vote_v2" WHERE "chatId" IN (SELECT id FROM "Chat" WHERE "userId" = ${userId})`;
    await sql`DELETE FROM "Message_v2" WHERE "chatId" IN (SELECT id FROM "Chat" WHERE "userId" = ${userId})`;
    await sql`DELETE FROM "Stream" WHERE "chatId" IN (SELECT id FROM "Chat" WHERE "userId" = ${userId})`;
    await sql`DELETE FROM "Chat" WHERE "userId" = ${userId}`;
    if (dataset !== "realistic") {
      return;
    }
    const long = "Uzun bir yanıt paragrafı, Türkçe ve English karışık. ".repeat(
      400
    );
    const html = `<!doctype html><html><body>${"<section><h2>Bölüm</h2><p>Synthetic</p></section>".repeat(300)}</body></html>`;
    for (let i = 0; i < 60; i++) {
      const chatId = crypto.randomUUID();
      const at = new Date(Date.now() - i * 3_600_000);
      await sql`INSERT INTO "Chat" ("id","userId","title","visibility","createdAt","modelId") VALUES (${chatId},${userId},${`${i % 2 ? "Haftalık plan" : "Research notes"} ${i} — ${"çok uzun başlık ".repeat(i % 5)}`},'private',${at},${i % 3 ? "auto" : "gemini-4-neon"})`;
      for (let m = 0; m < 6; m++) {
        await sql`INSERT INTO "Message_v2" ("id","chatId","role","parts","attachments","createdAt") VALUES (${crypto.randomUUID()},${chatId},${m % 2 ? "assistant" : "user"},${sql.json([{ type: "text", text: m % 2 ? long : `Soru ${m}` }])},${sql.json([])},${new Date(at.getTime() + m * 1000)})`;
      }
      if (i < 12) {
        await sql`INSERT INTO "Document" ("id","createdAt","title","content","text","userId") VALUES (${crypto.randomUUID()},${at},${`Sayfa ${i}`},${html},'html',${userId})`;
      }
    }
    for (let a = 0; a < 4; a++) {
      await sql`INSERT INTO "Approval" ("id","userId","class","toolName","actionDigest","summary","preview","origin","originId","status","expiresAt") VALUES (${crypto.randomUUID()},${userId},'send','gmailSend',${"a".repeat(64)},${`Send email ${a}`},${sql.json({ to: "someone@example.test" })},${a % 2 ? "telegram" : "chat"},${crypto.randomUUID()},'pending',${new Date(Date.now() + 30 * 60_000)})`;
    }
    for (let r = 0; r < 3; r++) {
      await sql`INSERT INTO "CronJob" ("id","userId","cronExpression","timezone","prompt","nextRunAt") VALUES (${crypto.randomUUID()},${userId},'0 8 * * *','Europe/Istanbul',${`Sabah özeti ${r}`},${new Date(Date.now() + 86_400_000)})`;
    }
  } finally {
    await sql.end();
  }
}

// Bounds for an idle home page. SWR polls (30 s badge, focus revalidation)
// stay far below these; a loop blows straight through them.
const MAX_REQUESTS_PER_PATH = 15;
const MAX_COMMITS_AFTER_SETTLE = 60;
const MAX_DOM_GROWTH = 200;
const MAX_HEAP_GROWTH_MB = 15;

type Sample = {
  t: number;
  domNodes: number;
  commits: number;
  rafCalls: number;
  timersSet: number;
  heapMb: number | null;
};

type RunReport = {
  browser: string;
  locale: string;
  mode: string;
  /** Cold loads whose server HTML React had to throw away (hydration). */
  hydrationFailures: number;
  crashed: boolean;
  pageErrors: string[];
  consoleErrors: string[];
  consoleWarnings: string[];
  requestsByPath: Record<string, number>;
  samples: Sample[];
  longTasks: number;
  failures: string[];
};

// iOS Home Screen web app: WebKit exposes navigator.standalone and matches
// (display-mode: standalone). Playwright cannot set either natively.
const STANDALONE = `
(() => {
  try {
    Object.defineProperty(Navigator.prototype, "standalone", {
      configurable: true,
      get: () => true,
    });
  } catch {}
  const mm = window.matchMedia.bind(window);
  window.matchMedia = (query) => {
    if (/display-mode:\\s*standalone/.test(query)) {
      const real = mm("(min-width: 0px)");
      return Object.assign(Object.create(real), { matches: true, media: query });
    }
    if (/display-mode:\\s*browser/.test(query)) {
      const real = mm("(max-width: 0px)");
      return Object.assign(Object.create(real), { matches: false, media: query });
    }
    return mm(query);
  };
})();
`;

const HYDRATION_ERROR =
  /Minified React error #(418|423|425)|Hydration failed|didn't match the client/i;

// Counts React commits through the DevTools hook (production React calls it
// when present), plus rAF and timer churn.
const INSTRUMENT = `
(() => {
  const w = window;
  w.__soak = { commits: 0, raf: 0, timers: 0, longTasks: 0 };
  const renderers = new Map();
  let nextId = 1;
  w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers,
    supportsFiber: true,
    isDisabled: false,
    inject(r) { const id = nextId++; renderers.set(id, r); return id; },
    onScheduleFiberRoot() {},
    onCommitFiberRoot() { w.__soak.commits++; },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    checkDCE() {},
  };
  const raf = w.requestAnimationFrame.bind(w);
  w.requestAnimationFrame = (cb) => { w.__soak.raf++; return raf(cb); };
  const st = w.setTimeout.bind(w);
  w.setTimeout = (...a) => { w.__soak.timers++; return st(...a); };
  const si = w.setInterval.bind(w);
  w.setInterval = (...a) => { w.__soak.timers++; return si(...a); };
  try {
    new PerformanceObserver((list) => {
      w.__soak.longTasks += list.getEntries().length;
    }).observe({ type: "longtask", buffered: true });
  } catch {}
})();
`;

async function authenticate(context: BrowserContext) {
  const value = await encode({
    secret,
    salt: "authjs.session-token",
    token: { id: userId, email: "owner@example.test", type: "regular" },
  });
  await context.addCookies([
    { name: "authjs.session-token", value, url: origin },
  ]);
}

async function heapMb(
  page: Page,
  cdp: Awaited<ReturnType<BrowserContext["newCDPSession"]>> | null
): Promise<number | null> {
  if (!cdp) {
    return null;
  }
  try {
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize } = (await cdp.send("Runtime.getHeapUsage")) as {
      usedSize: number;
    };
    return Math.round((usedSize / 1024 / 1024) * 10) / 10;
  } catch {
    return page
      .evaluate(() => {
        const mem = (
          performance as unknown as { memory?: { usedJSHeapSize: number } }
        ).memory;
        return mem
          ? Math.round((mem.usedJSHeapSize / 1_048_576) * 10) / 10
          : null;
      })
      .catch(() => null);
  }
}

async function newSoakContext(
  browser: Browser,
  browserName: string,
  locale: string,
  mode: string
): Promise<BrowserContext> {
  const device =
    browserName === "webkit" ? devices["iPhone 15 Pro"] : devices["Pixel 7"];
  const context = await browser.newContext({
    ...device,
    // A Home Screen app has no browser chrome: the page gets the full screen.
    ...(mode === "standalone"
      ? {
          viewport:
            browserName === "webkit"
              ? { width: 393, height: 852 }
              : { width: 412, height: 915 },
        }
      : {}),
    locale: locale === "tr" ? "tr-TR" : "en-US",
    timezoneId: locale === "tr" ? "Europe/Istanbul" : "America/New_York",
  });
  await authenticate(context);
  if (mode === "standalone") {
    await context.addInitScript(STANDALONE);
  }
  await context.addInitScript(INSTRUMENT);
  return context;
}

async function stubThirdParty(page: Page) {
  // Vercel BotID script stub (same as the sdk7 mobile test).
  await page.route("**/a-4-a/c.js*", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: "window.V_C.push({b:1,d:0});",
    })
  );
  // Never load third-party scripts (pyodide CDN) in the soak.
  await page.route(/^https:\/\/cdn\.jsdelivr\.net\//, (route) => route.abort());
}

/** Cold loads of `/`: how many had their server HTML thrown away. */
async function coldLoadHydrationFailures(
  browser: Browser,
  browserName: string,
  locale: string,
  mode: string,
  loads: number
): Promise<{ failures: number; samples: string[] }> {
  let failures = 0;
  const samples: string[] = [];
  for (let i = 0; i < loads; i++) {
    const context = await newSoakContext(browser, browserName, locale, mode);
    const page = await context.newPage();
    await stubThirdParty(page);
    let failed = false;
    const note = (text: string) => {
      if (HYDRATION_ERROR.test(text)) {
        failed = true;
        if (samples.length < 2) {
          samples.push(text.slice(0, 200));
        }
      }
    };
    page.on("pageerror", (err) => note(String(err.message)));
    page.on("console", (msg) => note(msg.text()));
    await page.goto(`${origin}/`, { waitUntil: "load" });
    await page
      .getByTestId("multimodal-input")
      .first()
      .waitFor({ timeout: 30_000 })
      .catch(() => undefined);
    await page.waitForTimeout(2500);
    if (failed) {
      failures++;
    }
    await context.close();
  }
  return { failures, samples };
}

async function soak(
  browser: Browser,
  browserName: string,
  locale: string,
  mode: string
): Promise<RunReport> {
  const cold =
    coldLoads > 1
      ? await coldLoadHydrationFailures(
          browser,
          browserName,
          locale,
          mode,
          coldLoads - 1
        )
      : { failures: 0, samples: [] };
  const context = await newSoakContext(browser, browserName, locale, mode);
  const page = await context.newPage();
  await stubThirdParty(page);

  const report: RunReport = {
    browser: browserName,
    locale,
    mode,
    hydrationFailures: cold.failures,
    crashed: false,
    pageErrors: [],
    consoleErrors: [],
    consoleWarnings: [],
    requestsByPath: {},
    samples: [],
    longTasks: 0,
    failures: [],
  };
  page.on("crash", () => {
    report.crashed = true;
  });
  page.on("pageerror", (err) => report.pageErrors.push(String(err.message)));
  page.on("console", (msg) => {
    const text = msg.text().slice(0, 300);
    if (msg.type() === "error") {
      report.consoleErrors.push(text);
    } else if (msg.type() === "warning") {
      report.consoleWarnings.push(text);
    }
  });
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.origin !== origin || url.pathname.startsWith("/_next/static")) {
      return;
    }
    const key = `${req.method()} ${url.pathname}`;
    report.requestsByPath[key] = (report.requestsByPath[key] ?? 0) + 1;
  });

  const cdp =
    browserName === "chromium" ? await context.newCDPSession(page) : null;

  await page.goto(`${origin}/`, { waitUntil: "load" });
  await page
    .getByTestId("multimodal-input")
    .first()
    .waitFor({ timeout: 30_000 })
    .catch(() => {
      report.failures.push("composer never rendered");
    });

  const started = Date.now();
  const step = 5000;
  while (Date.now() - started < seconds * 1000 && !report.crashed) {
    const counters = await page
      .evaluate(() => {
        const s = (
          window as unknown as {
            __soak: {
              commits: number;
              raf: number;
              timers: number;
              longTasks: number;
            };
          }
        ).__soak;
        return {
          domNodes: document.getElementsByTagName("*").length,
          commits: s.commits,
          rafCalls: s.raf,
          timersSet: s.timers,
          longTasks: s.longTasks,
        };
      })
      .catch(() => null);
    if (!counters) {
      report.failures.push("page stopped responding to evaluate()");
      break;
    }
    report.longTasks = counters.longTasks;
    report.samples.push({
      t: Math.round((Date.now() - started) / 1000),
      domNodes: counters.domNodes,
      commits: counters.commits,
      rafCalls: counters.rafCalls,
      timersSet: counters.timersSet,
      heapMb: await heapMb(page, cdp),
    });
    await page.waitForTimeout(step);
  }

  // Bounds.
  if (report.crashed) {
    report.failures.push("page crashed");
  }
  const soakHydrationFailed = [
    ...report.pageErrors,
    ...report.consoleErrors,
  ].some((m) => HYDRATION_ERROR.test(m));
  if (soakHydrationFailed) {
    report.hydrationFailures++;
  }
  if (report.hydrationFailures > 0) {
    report.failures.push(
      `hydration failed on ${report.hydrationFailures}/${coldLoads} cold loads (React threw the server HTML away and re-rendered the shell)${cold.samples[0] ? `: ${cold.samples[0]}` : ""}`
    );
  }
  if (report.pageErrors.length > 0) {
    report.failures.push(`page errors: ${report.pageErrors.length}`);
  }
  const loopLog = [...report.consoleErrors, ...report.consoleWarnings].find(
    (m) => /Maximum update depth|Minified React error #185/i.test(m)
  );
  if (loopLog) {
    report.failures.push(`React loop/hydration log: ${loopLog}`);
  }
  for (const [path, count] of Object.entries(report.requestsByPath)) {
    if (count > MAX_REQUESTS_PER_PATH) {
      report.failures.push(`${path} requested ${count}x`);
    }
  }
  // "Settled" = 10 s after the composer appeared.
  const settled = report.samples.find((s) => s.t >= 10) ?? report.samples[0];
  const last = report.samples.at(-1);
  if (settled && last && last !== settled) {
    const commits = last.commits - settled.commits;
    if (commits > MAX_COMMITS_AFTER_SETTLE) {
      report.failures.push(
        `${commits} React commits in ${last.t - settled.t}s while idle`
      );
    }
    if (last.domNodes - settled.domNodes > MAX_DOM_GROWTH) {
      report.failures.push(
        `DOM grew ${settled.domNodes} -> ${last.domNodes} nodes while idle`
      );
    }
    if (
      settled.heapMb !== null &&
      last.heapMb !== null &&
      last.heapMb - settled.heapMb > MAX_HEAP_GROWTH_MB
    ) {
      report.failures.push(
        `JS heap grew ${settled.heapMb} -> ${last.heapMb} MB while idle`
      );
    }
  }
  await context.close();
  return report;
}

function summary(r: RunReport): string {
  const first = r.samples[0];
  const last = r.samples.at(-1);
  const topPaths = Object.entries(r.requestsByPath)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([p, n]) => `${p}=${n}`)
    .join(", ");
  return [
    `[${r.browser}/${r.mode}/${r.locale}/${dataset}] ${r.failures.length ? "FAIL" : "PASS"} (hydration failures ${r.hydrationFailures}/${coldLoads} loads)`,
    `  commits ${first?.commits ?? "?"} -> ${last?.commits ?? "?"}, dom ${first?.domNodes ?? "?"} -> ${last?.domNodes ?? "?"}, heapMB ${first?.heapMb ?? "n/a"} -> ${last?.heapMb ?? "n/a"}, raf ${last?.rafCalls ?? "?"}, timers ${last?.timersSet ?? "?"}, longTasks ${r.longTasks}`,
    `  requests: ${topPaths}`,
    `  pageErrors ${r.pageErrors.length}, consoleErrors ${r.consoleErrors.length}, warnings ${r.consoleWarnings.length}`,
    ...r.consoleErrors.slice(0, 3).map((e) => `    console.error: ${e}`),
    ...r.pageErrors.slice(0, 3).map((e) => `    pageerror: ${e}`),
    ...r.failures.map((f) => `  ✗ ${f}`),
  ].join("\n");
}

async function main() {
  await seedDataset();
  const reports: RunReport[] = [];
  for (const name of browsers) {
    const launcher = name === "webkit" ? webkit : chromium;
    const browser = await launcher.launch();
    try {
      for (const mode of modes) {
        for (const locale of locales) {
          const r = await soak(browser, name, locale, mode);
          reports.push(r);
          console.log(summary(r));
        }
      }
    } finally {
      await browser.close();
    }
  }
  if (process.env.SOAK_JSON) {
    writeFileSync(process.env.SOAK_JSON, JSON.stringify(reports, null, 2));
  }
  const failed = reports.filter((r) => r.failures.length > 0);
  if (failed.length > 0) {
    console.error(
      `ios-home-soak: ${failed.length}/${reports.length} runs unbounded`
    );
    process.exit(1);
  }
  console.log(`ios-home-soak: ${reports.length} runs bounded`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
