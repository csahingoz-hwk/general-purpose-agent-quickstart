# Cloud Run move (Phase 2) — runbook

Written in Phase 2, **not executed**. Nothing here has been deployed, no
Scheduler job or Cloud Tasks queue exists yet, and no migration has been run.
Each step needs the owner's go. Names only — no secret values in this repo.

## What runs where

| Piece | Where | Entry point |
|---|---|---|
| App + API | Cloud Run service `gpa-app` (private until cut-over) | `node server.js` (Next.js standalone) |
| Executor slices | Same service | `POST /api/tasks/run` ← Cloud Tasks queue `gpa-task-slices` (OIDC) |
| Minute tick | Same service | `GET /api/cron/tick` ← Cloud Scheduler job `gpa-cron-tick` (OIDC), every minute |
| Backup tick | Mac mini | `ops/launchd/com.assistant.tick.plist` (curl + `CRON_SECRET`), off by default |

Request timeout 3,600 s (Phase 0). A Cloud Tasks HTTP attempt is capped at
1,800 s, so a slice started by Cloud Tasks hands over at ~1,710 s; one
started directly hands over at ~3,510 s (`TASK_HOST_TIMEOUT_SECONDS` minus a
margin). Every hand-over saves a checkpoint and enqueues the next slice.

## App environment added in Phase 2

| Name | Meaning |
|---|---|
| `TASK_HOST_TIMEOUT_SECONDS` | Host request timeout the slice deadline is derived from (default 3600; 300 on Vercel) |
| `TASK_DISPATCH_MODE` | `cloud-tasks` / `inline` / `none` (default: `cloud-tasks` when the two below are set, else `inline`) |
| `CLOUD_TASKS_QUEUE` | `projects/<p>/locations/<r>/queues/gpa-task-slices` |
| `TASKS_RUN_URL` | `https://<service>/api/tasks/run` |
| `TASKS_RUN_AUDIENCE` | Optional; OIDC audience for task calls (default: origin of `TASKS_RUN_URL`) |
| `INTERNAL_OIDC_INVOKER_EMAIL` | Service account Scheduler/Tasks sign as (`gpa-invoker@…`) |
| `INTERNAL_OIDC_AUDIENCES` | Comma list of accepted audiences (the service URL) |
| `CRON_SECRET` | Still accepted on `/api/cron/tick` and `/api/tasks/run` (backup ticker, manual ops) |
| `MAC_BRIDGE_RUNTIME_ENABLED`, `CLOUD_BROWSER_RUNTIME_ENABLED` | Left unset until Phases 5 / 8; tasks needing them fail fast with a clear reason |

On Cloud Run (`K_SERVICE` is set) Vertex uses the runtime service account's
metadata-server token; no Vercel OIDC, no keys.

## Order of operations (each step: owner go)

1. **Preview database branch.** Apply migrations to the preview Neon branch
   first — never production first:
   ```
   POSTGRES_URL=<preview-branch-url> pnpm db:migrate
   ```
   New: `0008_phase2_cronjob_executor.sql`, `0009_phase2_background_task.sql`
   (idempotent; `0009` creates `BackgroundTask` if absent, then adds columns).
2. **Secrets.** Create the Secret Manager secrets listed in `config.sh`
   (`SECRETS=…`) with `gcloud secrets create NAME --replication-policy=automatic`
   and add versions from a terminal the owner controls (`gcloud secrets versions add NAME --data-file=-`).
3. **Image + service.** `GCP_PROJECT=<id> ops/cloudrun/deploy.sh` prints the
   commands; `--execute` runs them (Cloud Build remote build, `gcloud run deploy`
   private, then sets `TASKS_RUN_URL` / `INTERNAL_OIDC_AUDIENCES` / `AUTH_URL`).
4. **Queue + tick.** `GCP_PROJECT=<id> ops/cloudrun/scheduler.sh` (print) /
   `--execute`: service accounts and roles, Cloud Tasks queue, Scheduler job
   `* * * * *` → `/api/cron/tick` with OIDC.
5. **Auth callbacks.** Add `<service-url>/api/auth/callback/google` and
   `/github` to the OAuth clients before any browser sign-in on Cloud Run.
6. **Acceptance on preview** (A2.1–A2.10) — see `docs/plan/PHASE_2_REPORT.md`.

Local container build (only where Docker exists):
```
docker build -f ops/cloudrun/Dockerfile -t gpa-app .
docker run --rm -p 8080:8080 --env-file <local env file> gpa-app
```

## Operating

- Stop scheduled fires: `gcloud scheduler jobs pause gpa-cron-tick --location europe-west1` (webhooks and Run now still work).
- Drain slices: `gcloud tasks queues pause gpa-task-slices --location europe-west1`; running slices finish their step and stop at the next checkpoint once the queue resumes.
- Logs: `[tasks] …` and `[cron] tick` lines (ids, counts, codes; never prompts or secrets).
