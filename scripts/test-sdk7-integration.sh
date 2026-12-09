#!/usr/bin/env bash
set -euo pipefail

# Requires a disposable PostgreSQL database exposed on 127.0.0.1:55432.
# Deliberately override service configuration only in this test subprocess.
export POSTGRES_URL='postgres://postgres:synthetic-local-test-password@127.0.0.1:55432/sdk7_tests'
export POSTGRES_URL_NON_POOLING="$POSTGRES_URL"
# The chat runs its real Vertex Gemini 4 path; tests/sdk7/provider-fixture.ts
# answers STS and Vertex with synthetic responses and refuses every other
# outbound request. Only these synthetic values are accepted by the fixture,
# and they shadow any real values in .env.local (Next never overrides a set
# variable).
export GOOGLE_VERTEX_PROJECT_ID=synthetic-sdk7-project
export GOOGLE_VERTEX_WORKLOAD_AUDIENCE='//iam.googleapis.com/projects/0/locations/global/workloadIdentityPools/synthetic/providers/synthetic'
export GOOGLE_VERTEX_LOCATION=global
export VERCEL_OIDC_TOKEN=synthetic-sdk7-oidc-token
# Keep the Google login and connector self-check off. No Copilot relay or
# GitHub token from the calling shell may reach the app.
export AUTH_GOOGLE_ID=
export AUTH_GOOGLE_SECRET=
unset CLOUD_COMPUTER_RELAY_URL CLOUD_COMPUTER_HMAC_SECRET REDIS_URL \
  COPILOT_GITHUB_TOKEN GH_TOKEN GITHUB_TOKEN || true
# vertex (default): the Gemini 4 lanes answer.
# copilot-fallback: Vertex is down (503) and the synthetic Copilot relay answers.
export SDK7_PROVIDER="${SDK7_PROVIDER:-vertex}"
case "$SDK7_PROVIDER" in
  vertex|copilot-fallback) ;;
  *) echo "Unknown SDK7_PROVIDER=$SDK7_PROVIDER" >&2; exit 1 ;;
esac
export APP_OWNER_EMAIL=owner@example.test
export AUTH_SECRET=synthetic-readiness-ui-secret-with-at-least-32-characters
export SDK7_CALL_LOG=/tmp/sdk7-provider-calls.jsonl
export NEXT_TELEMETRY_DISABLED=1
export NODE_OPTIONS="--import tsx --import $(pwd)/tests/sdk7/provider-fixture.ts"
export PORT=3101

case "$POSTGRES_URL" in
  *@127.0.0.1:55432/*) ;;
  *) echo "Refusing to run against a non-local database." >&2; exit 1 ;;
esac

node --import tsx lib/db/migrate.ts
node --input-type=module <<'JS'
import postgres from 'postgres';
import { readFileSync } from 'node:fs';
const sql = postgres(process.env.POSTGRES_URL);
try {
  await sql.unsafe(readFileSync('lib/db/usage-schema.sql', 'utf8'));
  await sql`INSERT INTO "User" (id,email,password) VALUES ('97a9a7c5-e220-425d-9589-7e63b607ca75','owner@example.test',null) ON CONFLICT (id) DO NOTHING`;
} finally { await sql.end(); }
JS
: > "$SDK7_CALL_LOG"
pnpm build
if [ "$SDK7_PROVIDER" = copilot-fallback ]; then
  # Server only (the build's cloud-computer self-check stays skipped).
  export CLOUD_COMPUTER_RELAY_URL=https://synthetic-sdk7-relay.invalid
  export CLOUD_COMPUTER_HMAC_SECRET=synthetic-sdk7-relay-hmac-secret
  export COPILOT_GITHUB_TOKEN=synthetic-sdk7-copilot-token
fi
if curl --silent --fail http://localhost:3101/login > /dev/null; then
  echo "Port 3101 is already in use; stop the prior test server first." >&2
  exit 1
fi
node node_modules/next/dist/bin/next start --hostname 127.0.0.1 > /tmp/sdk7-integration-server.log 2>&1 &
server_pid=$!
trap 'kill "$server_pid" 2>/dev/null || true' EXIT
for attempt in $(seq 1 30); do
  if curl --silent --fail http://localhost:3101/login > /dev/null; then
    break
  fi
  sleep 1
done
kill -0 "$server_pid"
curl --silent --fail http://localhost:3101/login > /dev/null
node --import tsx scripts/test-sdk7-mobile.ts
