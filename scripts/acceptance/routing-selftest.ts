/**
 * Calls the preview-only routing self-test endpoint (Phase 5).
 *
 *   pnpm exec tsx scripts/acceptance/routing-selftest.ts --url https://<preview>.vercel.app \
 *     [--checks vertex-global,force-429-copilot,bridge-health,bridge-run] \
 *     [--prompt "Reply with one word: ok"] [--bypass] [--secret-file ~/.config/gpa-bridge/secret]
 *
 * - Signs the request with the Mac bridge HMAC scheme using the secret file
 *   (default ~/.config/gpa-bridge/secret). The secret is never printed.
 * - `--bypass` sends `x-vercel-protection-bypass` from the env var
 *   VERCEL_AUTOMATION_BYPASS_SECRET (never printed) for protected previews.
 * - Prints the JSON result (the endpoint never returns secrets or headers).
 */
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { bridgeAuthHeaders } from "../../lib/mac-bridge/core.mjs";

function arg(name: string): string | undefined {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) {
    const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
    return eq ? eq.slice(name.length + 3) : undefined;
  }
  return process.argv[idx + 1];
}

async function main() {
  const base = arg("url")?.replace(/\/+$/, "");
  if (!base) {
    console.error(
      "usage: --url <https://preview-or-local-origin> [--checks a,b] [--prompt text] [--bypass]"
    );
    process.exit(64);
  }
  const secretFile =
    arg("secret-file")?.replace(/^~(?=\/)/, os.homedir()) ??
    path.join(os.homedir(), ".config", "gpa-bridge", "secret");
  let secret: string;
  try {
    secret = readFileSync(secretFile, "utf8").trim();
  } catch {
    console.error(`cannot read the secret file (${secretFile})`);
    process.exit(66);
  }
  if (secret.length < 32) {
    console.error("secret file content is too short");
    process.exit(65);
  }
  const checks = (
    arg("checks") ?? "vertex-global,force-429-copilot,bridge-health,bridge-run"
  )
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  const prompt = arg("prompt");
  const pathname = "/api/internal/routing-selftest";
  const body = JSON.stringify({ checks, ...(prompt ? { prompt } : {}) });
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...bridgeAuthHeaders(secret, { method: "POST", path: pathname, body }),
  };
  if (process.argv.includes("--bypass")) {
    const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
    if (bypass) {
      headers["x-vercel-protection-bypass"] = bypass;
    } else {
      console.error(
        "--bypass given but VERCEL_AUTOMATION_BYPASS_SECRET is not set; continuing without it"
      );
    }
  }
  const started = Date.now();
  const res = await fetch(`${base}${pathname}`, {
    method: "POST",
    headers,
    body,
    signal: AbortSignal.timeout(290_000),
  });
  const text = await res.text();
  console.log(`HTTP ${res.status} in ${Date.now() - started} ms`);
  try {
    console.log(JSON.stringify(JSON.parse(text), null, 2));
  } catch {
    console.log(text.slice(0, 500));
  }
  process.exit(res.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.name : "error");
  process.exit(1);
});
