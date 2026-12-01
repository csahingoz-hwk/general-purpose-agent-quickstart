# Shared names for the Cloud Run move (Phase 2). Names only — no secret values.
# Source this file; override with env vars before sourcing if needed.
: "${GCP_PROJECT:?set GCP_PROJECT (the hawkeyedlion project id)}"
: "${GCP_REGION:=europe-west1}"
: "${RUN_SERVICE:=gpa-app}"
: "${AR_REPO:=gpa}"
: "${IMAGE_TAG:=$(git rev-parse --short HEAD)}"
IMAGE="${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT}/${AR_REPO}/app:${IMAGE_TAG}"

# Service accounts
RUNTIME_SA="gpa-run@${GCP_PROJECT}.iam.gserviceaccount.com"        # the app itself
INVOKER_SA="gpa-invoker@${GCP_PROJECT}.iam.gserviceaccount.com"    # Scheduler + Tasks → app

# Cloud Tasks queue for executor slices
TASKS_QUEUE_NAME="gpa-task-slices"
TASKS_QUEUE="projects/${GCP_PROJECT}/locations/${GCP_REGION}/queues/${TASKS_QUEUE_NAME}"

# Cloud Scheduler minute tick
SCHEDULER_JOB="gpa-cron-tick"

# Request timeout: Cloud Run maximum confirmed in Phase 0 (3,600 s).
RUN_TIMEOUT_SECONDS=3600

# Secret Manager secret names (values are added by the owner, never here).
SECRETS=(
  AUTH_SECRET AUTH_GOOGLE_ID AUTH_GOOGLE_SECRET AUTH_GITHUB_ID AUTH_GITHUB_SECRET
  POSTGRES_URL REDIS_URL BLOB_READ_WRITE_TOKEN SECRET_VAULT_KEY
  CRON_SECRET WEBHOOK_HMAC_SECRET TELEGRAM_BOT_TOKEN TELEGRAM_WEBHOOK_SECRET
  CLOUD_COMPUTER_HMAC_SECRET FIRECRAWL_API_KEY FOOTBALL_DATA_API_KEY
  GITHUB_CONNECTOR_PAT COPILOT_GITHUB_TOKEN GEMINI_API_KEY
)
