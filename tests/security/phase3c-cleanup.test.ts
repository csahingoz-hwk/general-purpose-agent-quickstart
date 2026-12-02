import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { uiCopy, validateBilingualDictionary } from "../../lib/ui-copy";

// ---------------------------------------------------------------------------
// Scope item 1: the legacy OpenAI / Groq / AI Gateway chat code is gone.
// ---------------------------------------------------------------------------

const RETIRED_ENV_NAMES = [
  "OPENAI_API_KEY",
  "OPENAI_API_USAGE_ENABLED",
  "AI_GATEWAY_USAGE_ENABLED",
  "GROQ_API_KEY",
  "CHAT_PROVIDER",
  "ENABLE_LEGACY_GROQ",
  "VERIFIED_GROQ_MODELS",
] as const;

const CODE_ROOTS = ["lib", "app", "components", "hooks", "scripts"];
const ROOT_FILES = [
  "next.config.ts",
  "instrumentation.ts",
  "instrumentation-client.ts",
  "proxy.ts",
  "middleware.ts",
];

function codeFiles(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) {
        continue;
      }
      const path = join(dir, name);
      if (statSync(path).isDirectory()) {
        walk(path);
      } else if (/\.(ts|tsx|mts|mjs|js|sh)$/.test(name)) {
        out.push(path);
      }
    }
  };
  for (const root of CODE_ROOTS) {
    walk(root);
  }
  for (const file of ROOT_FILES) {
    try {
      statSync(file);
      out.push(file);
    } catch {
      /* optional root file */
    }
  }
  return out;
}

test("no app code (lib/app/components/hooks/scripts) reads a retired chat env name", () => {
  const offenders: string[] = [];
  for (const file of codeFiles()) {
    const source = readFileSync(file, "utf8");
    for (const name of RETIRED_ENV_NAMES) {
      if (new RegExp(`\\b${name}\\b`).test(source)) {
        offenders.push(`${file}: ${name}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test("no app code imports a Groq, OpenAI or AI Gateway provider", () => {
  const offenders: string[] = [];
  const forbidden = [
    /from\s+["']@ai-sdk\/(openai|groq|gateway)["']/,
    /import\(\s*["']@ai-sdk\/(openai|groq|gateway)["']\s*\)/,
    /\bcreateGateway\b/,
    /\bcreateOpenAI\b/,
    /\bcreateGroq\b/,
    /groq-model|groq-verification|routing\/gateway/,
    /api\.groq\.com/,
  ];
  // Voice dictation's optional OpenAI transcription (a vault key the owner
  // adds) is not a chat lane; every other file must not call OpenAI.
  const openAiHost = /api\.openai\.com/;
  for (const file of codeFiles()) {
    const source = readFileSync(file, "utf8");
    for (const pattern of forbidden) {
      if (pattern.test(source)) {
        offenders.push(`${file}: ${pattern}`);
      }
    }
    if (!file.startsWith(join("lib", "voice")) && openAiHost.test(source)) {
      offenders.push(`${file}: ${openAiHost}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test("the retired provider package is no longer a dependency", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  for (const name of ["@ai-sdk/openai", "@ai-sdk/groq", "@ai-sdk/gateway"]) {
    assert.equal(name in deps, false, `${name} still listed`);
  }
});

test("chat runs only on the Vertex Gemini 4 lanes and the Copilot Haiku fallback; never on gemini-3.8-flash", async () => {
  const { premiumModels } = await import("../../lib/ai/routing/catalog");
  const { chatModels, getCapabilities } = await import("../../lib/ai/models");
  assert.deepEqual(Object.keys(premiumModels).sort(), [
    "claude-haiku-5.5",
    "gemini-4-hydrogen",
    "gemini-4-neon",
    // Phase 5: the owner's Mac mini CLIs (subscription, $0 cash).
    "mac-bridge",
  ]);
  assert.deepEqual(
    chatModels.map((m) => m.id),
    ["gemini-4-hydrogen", "gemini-4-neon"]
  );
  const caps = Object.keys(getCapabilities());
  assert.ok(caps.every((id) => !/gpt|groq|oss|3\.8-flash/.test(id)));
  const providers = readFileSync("lib/ai/providers.ts", "utf8");
  assert.doesNotMatch(providers, /fixture|synthetic/i);
});

test("the sdk7 fixture answers Vertex (and the Copilot relay) with synthetic values only", () => {
  const fixture = readFileSync("tests/sdk7/provider-fixture.ts", "utf8");
  const script = readFileSync("scripts/test-sdk7-integration.sh", "utf8");
  assert.match(fixture, /aiplatform\.googleapis\.com/);
  assert.match(fixture, /sts\.googleapis\.com/);
  assert.match(fixture, /Fixture cannot forward a real credential/);
  assert.match(fixture, /blocked outbound request/);
  assert.doesNotMatch(fixture, /groq|openai\.com/i);
  for (const name of RETIRED_ENV_NAMES) {
    assert.doesNotMatch(script, new RegExp(`\\b${name}\\b`));
  }
  // Every value the script exports for Google or Copilot is synthetic.
  for (const line of script.split("\n")) {
    const m = line.match(
      /^\s*export\s+(GOOGLE_VERTEX_PROJECT_ID|VERCEL_OIDC_TOKEN|COPILOT_GITHUB_TOKEN|CLOUD_COMPUTER_RELAY_URL|CLOUD_COMPUTER_HMAC_SECRET)=(.*)$/
    );
    if (m) {
      assert.match(m[2], /synthetic/, `${m[1]} must be synthetic`);
    }
  }
  assert.match(script, /@127\.0\.0\.1:55432\//);
});

// ---------------------------------------------------------------------------
// Scope item 8: Skills and Routines pages are bilingual.
// ---------------------------------------------------------------------------

const LOCALISED_PAGES = [
  "app/(chat)/skills/page.tsx",
  "app/(chat)/routines/page.tsx",
];

/** Text that is not a user-facing English label (code, ids, symbols). */
function isAllowedLiteral(text: string): boolean {
  const t = text.trim();
  return (
    t.length === 0 ||
    !/[A-Za-z]{2,}/.test(t) ||
    /^@skill:/.test(t) ||
    /^[a-z0-9_.:/*-]+$/.test(t) ||
    // IANA time zone example such as Europe/London
    /^[A-Z][A-Za-z]+\/[A-Z][A-Za-z_]+$/.test(t)
  );
}

function hardCodedLabels(source: string): string[] {
  const found: string[] = [];
  // JSX text between tags, e.g. <span>Pause</span>
  for (const m of source.matchAll(/>([^<>{}]+)</g)) {
    // Skip spans that are JSX expression syntax, e.g. `) : ready ? (`.
    if (!isAllowedLiteral(m[1]) && !/=>|&&|\|\||\?\s*\(|^\s*\)/.test(m[1])) {
      found.push(m[1].trim());
    }
  }
  // User-visible attributes with a string literal.
  for (const m of source.matchAll(
    /\b(placeholder|aria-label|title|alt)=["']([^"']+)["']/g
  )) {
    if (!isAllowedLiteral(m[2]) && !/^[\d\s*:-]+$/.test(m[2])) {
      found.push(`${m[1]}="${m[2]}"`);
    }
  }
  // Toast / error messages with a literal sentence.
  for (const m of source.matchAll(
    /(description:|new Error\()\s*(?:[^,)]*\?\?\s*)?["'`]([^"'`]+)["'`]/g
  )) {
    if (!isAllowedLiteral(m[2])) {
      found.push(m[2]);
    }
  }
  return found;
}

test("Skills and Routines pages have no hard-coded English labels left", () => {
  for (const page of LOCALISED_PAGES) {
    const source = readFileSync(page, "utf8");
    assert.match(source, /useUiLocale\(\)/, `${page} must use the dictionary`);
    assert.deepEqual(hardCodedLabels(source), [], page);
  }
});

test("EN/TR: every Skills and Routines key exists in both languages with Turkish characters", () => {
  const report = validateBilingualDictionary(
    uiCopy.en as unknown as Record<string, unknown>,
    uiCopy.tr as unknown as Record<string, unknown>
  );
  assert.deepEqual(report.missingInTr, []);
  assert.deepEqual(report.missingInEn, []);
  assert.deepEqual(report.emptyInEn, []);
  assert.deepEqual(report.emptyInTr, []);

  const used = new Set<string>();
  for (const page of LOCALISED_PAGES) {
    const source = readFileSync(page, "utf8");
    for (const m of source.matchAll(
      /\b(?:copy\.|["'])((?:routines|skills)_[A-Za-z0-9_]+)/g
    )) {
      used.add(m[1]);
    }
  }
  assert.ok(used.size >= 60, `only ${used.size} keys found`);
  const en = uiCopy.en as unknown as Record<string, string>;
  const tr = uiCopy.tr as unknown as Record<string, string>;
  for (const key of used) {
    assert.ok(en[key]?.trim(), `EN missing ${key}`);
    assert.ok(tr[key]?.trim(), `TR missing ${key}`);
  }
  // Placeholders survive translation.
  for (const key of Object.keys(en).filter((k) =>
    /^(routines|skills)_/.test(k)
  )) {
    const enVars = [...en[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const trVars = [...tr[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(trVars, enVars, `placeholders differ for ${key}`);
  }
  assert.equal(tr.routines_testRun, "Deneme çalıştır");
  assert.equal(tr.routines_pause, "Duraklat");
  assert.match(tr.routines_nextWindow, /^Sonraki zaman: \{next\}/);
  assert.doesNotMatch(
    Object.keys(tr)
      .filter((k) => /^(routines|skills)_/.test(k))
      .map((k) => tr[k])
      .join(" "),
    /Ã|Ä±|Å|�/
  );
});
