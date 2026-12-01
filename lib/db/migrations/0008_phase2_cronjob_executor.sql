ALTER TABLE "CronJob" ADD COLUMN "modelId" varchar(64);--> statement-breakpoint
ALTER TABLE "CronJob" ADD COLUMN "effort" varchar(16);--> statement-breakpoint
ALTER TABLE "CronJob" ADD COLUMN "botSlug" varchar(80);--> statement-breakpoint
ALTER TABLE "CronJob" ADD COLUMN "lastRunTaskId" uuid;