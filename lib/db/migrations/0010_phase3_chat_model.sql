-- Phase 3: per-chat model choice, effort and bot (REDESIGN_PLAN §5.2, A3.1),
-- per-bot default model (scope item 7) and no reservation amounts (D8).
-- Every statement is idempotent. Not run by the author: apply to the preview
-- Neon branch first. "BackgroundTask"."modelId" / "effort" already exist
-- (0009). Tables created at run time from parity/usage SQL are guarded with
-- to_regclass so a fresh database does not fail here.
ALTER TABLE "Chat" ADD COLUMN IF NOT EXISTS "modelId" varchar(64);--> statement-breakpoint
ALTER TABLE "Chat" ADD COLUMN IF NOT EXISTS "effort" varchar(16);--> statement-breakpoint
ALTER TABLE "Chat" ADD COLUMN IF NOT EXISTS "botSlug" varchar(80);--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('"BotProfile"') IS NOT NULL THEN
    -- The column default was a retired model name; "auto" = Hydrogen with
    -- escalation to Neon.
    ALTER TABLE "BotProfile" ALTER COLUMN "defaultModel" SET DEFAULT 'auto';
    UPDATE "BotProfile" SET "defaultModel" = 'auto'
      WHERE "defaultModel" IN ('gpt-6-luna', 'gpt-6.1-terra', 'openai/gpt-oss-20b', 'openai/gpt-oss-120b');
  END IF;
  IF to_regclass('"ChatBotBinding"') IS NOT NULL THEN
    -- Carry existing bindings onto the chat row, which is now the source.
    UPDATE "Chat" c SET "botSlug" = b."botSlug"
      FROM "ChatBotBinding" b
      WHERE b."chatId" = c."id" AND c."botSlug" IS NULL;
  END IF;
  IF to_regclass('"ModelUsage"') IS NOT NULL THEN
    -- D8: nothing is reserved any more; the column stays for old rows only.
    ALTER TABLE "ModelUsage" ALTER COLUMN "reservedUsd" SET DEFAULT 0;
  END IF;
END $$;
