import { spawnSync } from "node:child_process";

function runScripts(scripts: string[]): void {
  for (const script of scripts) {
    const result = spawnSync(process.execPath, ["--import", "tsx", script], {
      stdio: "inherit",
    });
    if (result.error) {
      console.error(`Failed to start ${script}`, result.error);
    }
    if (result.status !== 0) {
      process.exitCode = result.status ?? 1;
      return;
    }
  }
}

const args = process.argv.slice(2);
const isVercelProduction =
  process.env.VERCEL === "1" && process.env.VERCEL_ENV === "production";
const liveChecks = [
  "scripts/cloud-computer-selfcheck.ts",
  "scripts/redis-selfcheck.ts",
  "scripts/vertex-selfcheck.ts",
  "scripts/live-voice-selfcheck.ts",
  "scripts/google-connector-selfcheck.ts",
];

if (args.length === 1 && args[0] === "--live-checks") {
  runScripts(liveChecks);
} else if (args.length === 0) {
  runScripts([
    ...(isVercelProduction ? ["lib/db/migrate.ts", ...liveChecks] : []),
    "scripts/build.ts",
  ]);
} else {
  console.error("Expected no arguments or --live-checks");
  process.exitCode = 1;
}
