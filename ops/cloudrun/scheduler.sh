#!/usr/bin/env bash
# One-time setup for the executor queue and the minute tick (D3).
# DRY RUN BY DEFAULT; --execute runs it. NOT executed in Phase 2: the
# Scheduler job needs the deployed service URL, secrets and the owner's go.
set -euo pipefail
cd "$(dirname "$0")/../.."
source ops/cloudrun/config.sh

EXECUTE=0
[[ "${1:-}" == "--execute" ]] && EXECUTE=1
run() {
  printf '+'; printf ' %q' "$@"; printf '\n'
  if [[ $EXECUTE == 1 ]]; then "$@"; fi
}

URL=$(gcloud run services describe "$RUN_SERVICE" --project "$GCP_PROJECT" \
  --region "$GCP_REGION" --format 'value(status.url)' 2>/dev/null || echo "https://SERVICE_URL")

# Service accounts: runtime (the app) and invoker (Scheduler/Tasks → app).
run gcloud iam service-accounts create gpa-run --project "$GCP_PROJECT" \
  --display-name "GPA Cloud Run runtime"
run gcloud iam service-accounts create gpa-invoker --project "$GCP_PROJECT" \
  --display-name "GPA Scheduler/Tasks invoker"
# Runtime: Vertex, Secret Manager, enqueue Cloud Tasks, act as the invoker
# when attaching OIDC tokens to tasks.
for role in roles/aiplatform.user roles/secretmanager.secretAccessor roles/cloudtasks.enqueuer; do
  run gcloud projects add-iam-policy-binding "$GCP_PROJECT" \
    --member "serviceAccount:${RUNTIME_SA}" --role "$role" --condition=None
done
run gcloud iam service-accounts add-iam-policy-binding "$INVOKER_SA" --project "$GCP_PROJECT" \
  --member "serviceAccount:${RUNTIME_SA}" --role roles/iam.serviceAccountUser
# Invoker may call the private service.
run gcloud run services add-iam-policy-binding "$RUN_SERVICE" --project "$GCP_PROJECT" \
  --region "$GCP_REGION" --member "serviceAccount:${INVOKER_SA}" --role roles/run.invoker

# Executor slice queue: one attempt per slice name; retries for 5xx only.
run gcloud tasks queues create "$TASKS_QUEUE_NAME" --project "$GCP_PROJECT" \
  --location "$GCP_REGION" \
  --max-concurrent-dispatches 4 --max-dispatches-per-second 2 \
  --max-attempts 5 --min-backoff 30s --max-backoff 600s

# Minute tick → /api/cron/tick with an OIDC token (audience = service URL).
run gcloud scheduler jobs create http "$SCHEDULER_JOB" --project "$GCP_PROJECT" \
  --location "$GCP_REGION" \
  --schedule "* * * * *" --time-zone "Etc/UTC" \
  --uri "${URL}/api/cron/tick" --http-method GET \
  --oidc-service-account-email "$INVOKER_SA" --oidc-token-audience "$URL" \
  --attempt-deadline 60s

echo "Pause/resume: gcloud scheduler jobs pause|resume $SCHEDULER_JOB --location $GCP_REGION"
