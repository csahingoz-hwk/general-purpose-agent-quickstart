-- Phase 4: approvals and vault, version 2 (REDESIGN_PLAN §4.4, §6.2, §6.3).
-- Every statement is idempotent and safe to re-run (IF NOT EXISTS, to_regclass
-- guards, value rewrites that only touch old values). Not run by the author:
-- apply to the preview Neon branch first.
--
-- "ToolApprovalRule", "VaultSecret" and "ToolExecutionJournal" were created at
-- run time from lib/db/parity-schema.sql. They are created here first (no-op
-- where they exist) so the changes below also run on a fresh database.

-- 1. One approval object, many surfaces.
CREATE TABLE IF NOT EXISTS "Approval" (
	"id" uuid PRIMARY KEY NOT NULL,
	"userId" uuid NOT NULL,
	"class" varchar(24) NOT NULL,
	"toolName" varchar(80) NOT NULL,
	"actionDigest" varchar(64) NOT NULL,
	"summary" varchar(500) NOT NULL,
	"preview" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"origin" varchar(16) NOT NULL,
	"originId" varchar(160) NOT NULL,
	"toolCallId" varchar(160),
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"expiresAt" timestamp with time zone,
	"decidedVia" varchar(16),
	"decidedAt" timestamp with time zone,
	"executedAt" timestamp with time zone,
	"supersededById" uuid,
	"sealed" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Approval_userId_User_id_fk') THEN
    ALTER TABLE "Approval" ADD CONSTRAINT "Approval_userId_User_id_fk"
      FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Approval_status_check') THEN
    ALTER TABLE "Approval" ADD CONSTRAINT "Approval_status_check"
      CHECK ("status" IN ('pending', 'approved', 'denied', 'expired', 'superseded', 'executed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Approval_class_check') THEN
    ALTER TABLE "Approval" ADD CONSTRAINT "Approval_class_check"
      CHECK ("class" IN ('send', 'destructive', 'purchase', 'install', 'credential', 'local-control', 'spend', 'write', 'read'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Approval_origin_check') THEN
    ALTER TABLE "Approval" ADD CONSTRAINT "Approval_origin_check"
      CHECK ("origin" IN ('chat', 'task', 'routine', 'telegram', 'webhook', 'voice', 'vault'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Approval_decidedVia_check') THEN
    ALTER TABLE "Approval" ADD CONSTRAINT "Approval_decidedVia_check"
      CHECK ("decidedVia" IS NULL OR "decidedVia" IN ('web', 'telegram', 'mac', 'api'));
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "Approval_user_status_created"
  ON "Approval" ("userId", "status", "createdAt" DESC);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "Approval_origin_call"
  ON "Approval" ("userId", "origin", "originId", "toolCallId");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "Approval_pending_expiry"
  ON "Approval" ("expiresAt")
  WHERE "status" = 'pending' AND "expiresAt" IS NOT NULL;--> statement-breakpoint
-- At most one live (pending/approved) row per call and digest.
CREATE UNIQUE INDEX IF NOT EXISTS "Approval_live_call_digest"
  ON "Approval" ("userId", "origin", "originId", COALESCE("toolCallId", ''), "actionDigest")
  WHERE "status" IN ('pending', 'approved');--> statement-breakpoint

-- 2. Vault use log: name, tool, task, time — never the value.
CREATE TABLE IF NOT EXISTS "VaultUseLog" (
	"id" uuid PRIMARY KEY NOT NULL,
	"userId" uuid NOT NULL,
	"secretName" varchar(120) NOT NULL,
	"tool" varchar(80) NOT NULL,
	"taskId" varchar(64),
	"at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'VaultUseLog_userId_User_id_fk') THEN
    ALTER TABLE "VaultUseLog" ADD CONSTRAINT "VaultUseLog_userId_User_id_fk"
      FOREIGN KEY ("userId") REFERENCES "public"."User"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "VaultUseLog_user_at"
  ON "VaultUseLog" ("userId", "at" DESC);--> statement-breakpoint

-- 3. Vault v2 columns on "VaultSecret".
CREATE TABLE IF NOT EXISTS "VaultSecret" (
  "id" uuid PRIMARY KEY,
  "userId" uuid NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL,
  "provider" varchar(64) NOT NULL DEFAULT 'custom',
  "ciphertext" text NOT NULL,
  "iv" varchar(64) NOT NULL,
  "authTag" varchar(64) NOT NULL,
  "keyHint" varchar(16) NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("userId", "name")
);--> statement-breakpoint
ALTER TABLE "VaultSecret" ADD COLUMN IF NOT EXISTS "keyVersion" varchar(32);--> statement-breakpoint
ALTER TABLE "VaultSecret" ADD COLUMN IF NOT EXISTS "kind" varchar(16) DEFAULT 'connector' NOT NULL;--> statement-breakpoint
ALTER TABLE "VaultSecret" ADD COLUMN IF NOT EXISTS "lastUsedAt" timestamp with time zone;--> statement-breakpoint
-- Rows sealed by the pre-Phase-4 vault: readable only for the one-time
-- upgrade (lazy on first read, or the rotation job) while SECRET_VAULT_KEY is set.
UPDATE "VaultSecret" SET "keyVersion" = 'legacy' WHERE "keyVersion" IS NULL;--> statement-breakpoint
UPDATE "VaultSecret" SET "kind" = 'oauth'
  WHERE "kind" = 'connector'
    AND ("provider" = 'google' OR "name" LIKE 'GOOGLE_CONNECTOR_%');--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'VaultSecret_kind_check') THEN
    ALTER TABLE "VaultSecret" ADD CONSTRAINT "VaultSecret_kind_check"
      CHECK ("kind" IN ('oauth', 'site_login', 'connector'));
  END IF;
END $$;--> statement-breakpoint

-- 4. Owner rules: allow_automatically / ask_first, plus scope.
CREATE TABLE IF NOT EXISTS "ToolApprovalRule" (
  "id" uuid PRIMARY KEY,
  "userId" uuid NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "toolName" varchar(80) NOT NULL,
  "decision" varchar(24) NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
ALTER TABLE "ToolApprovalRule" ADD COLUMN IF NOT EXISTS "scope" varchar(16) DEFAULT 'tool' NOT NULL;--> statement-breakpoint
ALTER TABLE "ToolApprovalRule" ALTER COLUMN "decision" TYPE varchar(24);--> statement-breakpoint
DO $$
DECLARE c record;
BEGIN
  -- The run-time table had CHECK (decision IN ('always_allow','never_allow'))
  -- and UNIQUE ("userId", "toolName"). Drop both (any name) before rewriting.
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = '"ToolApprovalRule"'::regclass
      AND contype IN ('c', 'u')
      AND conname NOT IN ('ToolApprovalRule_decision_v2_check', 'ToolApprovalRule_scope_check')
  LOOP
    EXECUTE format('ALTER TABLE "ToolApprovalRule" DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;--> statement-breakpoint
UPDATE "ToolApprovalRule" SET "decision" = 'allow_automatically' WHERE "decision" = 'always_allow';--> statement-breakpoint
UPDATE "ToolApprovalRule" SET "decision" = 'ask_first' WHERE "decision" = 'never_allow';--> statement-breakpoint
UPDATE "ToolApprovalRule" SET "decision" = 'ask_first'
  WHERE "decision" NOT IN ('allow_automatically', 'ask_first');--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ToolApprovalRule_decision_v2_check') THEN
    ALTER TABLE "ToolApprovalRule" ADD CONSTRAINT "ToolApprovalRule_decision_v2_check"
      CHECK ("decision" IN ('allow_automatically', 'ask_first'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ToolApprovalRule_scope_check') THEN
    ALTER TABLE "ToolApprovalRule" ADD CONSTRAINT "ToolApprovalRule_scope_check"
      CHECK ("scope" IN ('tool', 'class'));
  END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ToolApprovalRule_user_scope_tool"
  ON "ToolApprovalRule" ("userId", "scope", "toolName");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ToolApprovalRule_user_updated"
  ON "ToolApprovalRule" ("userId", "updatedAt" DESC);--> statement-breakpoint

-- 5. Execution journal: approval-bound runs are recorded as 'executed'
-- (status is free text, varchar(24)); created here for fresh databases.
CREATE TABLE IF NOT EXISTS "ToolExecutionJournal" (
  "id" uuid PRIMARY KEY,
  "userId" uuid NOT NULL REFERENCES "User"("id") ON DELETE CASCADE,
  "chatId" uuid NOT NULL,
  "toolCallId" varchar(160) NOT NULL,
  "toolName" varchar(80) NOT NULL,
  "digest" varchar(64) NOT NULL,
  "bootId" varchar(64) NOT NULL,
  "status" varchar(24) NOT NULL DEFAULT 'in_flight',
  "startedAt" timestamptz NOT NULL DEFAULT now(),
  "finishedAt" timestamptz,
  UNIQUE ("chatId", "toolCallId")
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ToolExecutionJournal_user_status"
  ON "ToolExecutionJournal" ("userId", "status");
