-- Phase 2 (D2, D11): durable executor columns on "BackgroundTask".
-- The table was created at run time from lib/db/parity-schema.sql; this
-- migration first creates it the same way (no-op where it exists) so the
-- column additions can run on a fresh database, then adds the executor
-- columns. Every statement is idempotent. Not run by the author: apply to the
-- preview Neon branch first.
CREATE TABLE IF NOT EXISTS "BackgroundTask" (
  "id" uuid PRIMARY KEY,
  "userId" uuid NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "kind" varchar(48) NOT NULL DEFAULT 'routine',
  "title" varchar(200) NOT NULL,
  "prompt" text NOT NULL,
  "status" varchar(32) NOT NULL DEFAULT 'queued',
  "riskLevel" varchar(16) NOT NULL DEFAULT 'medium',
  "scheduleId" uuid REFERENCES "CronJob"("id") ON DELETE SET NULL,
  "steps" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "output" text,
  "error" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "startedAt" timestamptz,
  "finishedAt" timestamptz
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "BackgroundTask_user_created"
  ON "BackgroundTask" ("userId", "createdAt" DESC);--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "chatId" uuid;--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "parentTaskId" uuid REFERENCES "BackgroundTask"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "modelId" varchar(64);--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "effort" varchar(16);--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "checkpoint" jsonb;--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "leaseUntil" timestamptz;--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "leaseOwner" varchar(64);--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "attempts" integer NOT NULL DEFAULT 0;--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "runtime" varchar(24) NOT NULL DEFAULT 'cloud';--> statement-breakpoint
ALTER TABLE "BackgroundTask" ADD COLUMN IF NOT EXISTS "origin" varchar(24) NOT NULL DEFAULT 'chat';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "BackgroundTask_runnable"
  ON "BackgroundTask" ("status", "leaseUntil")
  WHERE "status" IN ('queued', 'running');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "BackgroundTask_parent"
  ON "BackgroundTask" ("parentTaskId")
  WHERE "parentTaskId" IS NOT NULL;
