import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { vertexEnabled } from "../lib/ai/routing/catalog";

function main() {
  console.log(
    `Subscription model lane: ${vertexEnabled() ? "Google Cloud Vertex AI WIF (Ultra credit, zero pay-per-use APIs)" : "disabled"}; build does not perform paid inference`
  );
  const result = spawnSync(
    process.execPath,
    [resolve("node_modules/next/dist/bin/next"), "build"],
    {
      stdio: "inherit",
      env: { ...process.env, APP_BUILD_COMPILING: "1" },
    }
  );
  process.exitCode = result.status ?? 1;
}

try {
  main();
} catch {
  console.error("Build preparation failed");
  process.exitCode = 1;
}
