import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * iOS home crash (Phase 4 preview): on every cold load of `/` in WebKit the
 * chat shell failed to hydrate (React #418). `<Artifact>` read the window
 * size during its first client render (usehooks-ts `useWindowSize()` defaults
 * to `initializeWithValue: true`), so a phone rendered `null` where the
 * server HTML had the desktop placeholder `<div data-testid="artifact">`.
 * React then threw the streamed server HTML of the whole chat shell away and
 * rendered it again on the client. The first client render must equal the
 * server render; the real size arrives in a layout effect after hydration.
 */

const ROOT = resolve(import.meta.dirname, "../..");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...sourceFiles(full));
    } else if (entry.endsWith(".ts") || entry.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

test("every useWindowSize() call is hydration-safe (initializeWithValue: false)", () => {
  const offenders: string[] = [];
  let calls = 0;
  for (const dir of ["app", "components", "hooks", "artifacts"]) {
    for (const file of sourceFiles(join(ROOT, dir))) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/useWindowSize\(([^)]*)\)/g)) {
        calls++;
        if (!/initializeWithValue:\s*false/.test(match[1] ?? "")) {
          offenders.push(`${relative(ROOT, file)}: ${match[0]}`);
        }
      }
    }
  }
  assert.ok(calls >= 2, "expected the Artifact and composer callers");
  assert.deepEqual(offenders, []);
});

test("Artifact renders the same placeholder on server and first client render", () => {
  const source = readFileSync(
    join(ROOT, "components/chat/artifact.tsx"),
    "utf8"
  );
  assert.match(
    source,
    /useWindowSize\(\{\s*initializeWithValue:\s*false,?\s*\}\)/
  );
  // The placeholder branch is what the server renders (no window => not
  // mobile); it must stay reachable on the client's first render.
  assert.match(source, /if \(!artifact\.isVisible && !isMobile\)/);
});

test("behaviour: a client first render with the default reads the window (mismatch), the fix does not", async () => {
  // Simulate the browser: usehooks-ts decides server vs client at import.
  const g = globalThis as unknown as { window?: unknown };
  const hadWindow = "window" in g;
  g.window = {
    innerWidth: 390,
    innerHeight: 844,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  try {
    const { useWindowSize } = await import("usehooks-ts");
    // Same branch shape as Artifact: desktop placeholder vs nothing.
    const branch = (width: number | undefined) =>
      (width ? width < 768 : false)
        ? null
        : createElement("div", { "data-testid": "artifact" });
    const DefaultProbe = () => branch(useWindowSize().width);
    const SafeProbe = () =>
      branch(useWindowSize({ initializeWithValue: false }).width);
    const Probe = ({ safe }: { safe: boolean }) =>
      createElement(safe ? SafeProbe : DefaultProbe);
    // What the server streamed for `/` (no window => placeholder).
    const serverHtml = '<div data-testid="artifact"></div>';
    // renderToStaticMarkup runs state initialisers but no effects, i.e. the
    // render React compares with the server HTML during hydration.
    assert.equal(
      renderToStaticMarkup(createElement(Probe, { safe: false })),
      "",
      "default useWindowSize renders the phone branch on the first client render"
    );
    assert.equal(
      renderToStaticMarkup(createElement(Probe, { safe: true })),
      serverHtml
    );
  } finally {
    if (!hadWindow) {
      Reflect.deleteProperty(g, "window");
    }
  }
});
