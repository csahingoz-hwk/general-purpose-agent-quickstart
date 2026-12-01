#!/usr/bin/env bash
# Deploy the app container to Cloud Run (Phase 2).
#
# DRY RUN BY DEFAULT: prints the commands. Pass --execute to run them, and
# only with the owner's go and a database branch that has migrations
# 0008/0009 applied. This script was written but NOT executed in Phase 2.
#
#   GCP_PROJECT=... ops/cloudrun/deploy.sh            # print
#   GCP_PROJECT=... ops/cloudrun/deploy.sh --execute  # run
set -euo pipefail
cd "$(dirname "$0")/../.."
source ops/cloudrun/config.sh

EXECUTE=0
[[ "${1:-}" == "--execute" ]] && EXECUTE=1
run() {
  printf '+'; printf ' %q' "$@"; printf '\n'
  if [[ $EXECUTE == 1 ]]; then "$@"; fi
}

secret_flags=()
for s in "${SECRETS[@]}"; do secret_flags+=("${s}=${s}:latest"); done
SECRET_ARG=$(IFS=,; echo "${secret_flags[*]}")

# 1. Image (remote build; no local Docker needed).
run gcloud builds submit --project "$GCP_PROJECT" \
  --config ops/cloudrun/cloudbuild.yaml --substitutions "_IMAGE=${IMAGE}" .

# 2. Service. Private (no unauthenticated access) until auth callback URLs
#    and the custom domain are moved; the web UI stays on Vercel meanwhile.
run gcloud run deploy "$RUN_SERVICE" --project "$GCP_PROJECT" --region "$GCP_REGION" \
  --image "$IMAGE" \
  --service-account "$RUNTIME_SA" \
  --no-allow-unauthenticated \
  --timeout "${RUN_TIMEOUT_SECONDS}" \
  --concurrency 20 --cpu 1 --memory 1Gi \
  --min-instances 0 --max-instances 4 \
  --set-secrets "$SECRET_ARG" \
  --set-env-vars "GOOGLE_VERTEX_PROJECT_ID=${GCP_PROJECT},GOOGLE_VERTEX_LOCATION=global,TASK_HOST_TIMEOUT_SECONDS=${RUN_TIMEOUT_SECONDS},CLOUD_TASKS_QUEUE=${TASKS_QUEUE},INTERNAL_OIDC_INVOKER_EMAIL=${INVOKER_SA},CRON_TICK_SOURCE=cloud-scheduler,ROUTINES_ENABLED=true"

# 3. Now that the URL exists, point the executor and OIDC checks at it.
URL=$(gcloud run services describe "$RUN_SERVICE" --project "$GCP_PROJECT" \
  --region "$GCP_REGION" --format 'value(status.url)' 2>/dev/null || echo "https://SERVICE_URL")
run gcloud run services update "$RUN_SERVICE" --project "$GCP_PROJECT" --region "$GCP_REGION" \
  --update-env-vars "TASKS_RUN_URL=${URL}/api/tasks/run,INTERNAL_OIDC_AUDIENCES=${URL},AUTH_URL=${URL}"

echo "Next: ops/cloudrun/scheduler.sh (queue + minute tick)."
