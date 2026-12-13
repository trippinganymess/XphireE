ALTER TABLE "discovery_runs" ADD COLUMN "delivery_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD COLUMN "last_delivery_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "discovery_runs" ADD COLUMN "next_delivery_at" timestamp with time zone DEFAULT now();--> statement-breakpoint
CREATE INDEX "discovery_runs_delivery_due_idx" ON "discovery_runs" USING btree ("status","next_delivery_at");--> statement-breakpoint
UPDATE "discovery_runs" SET "status" = 'queued', "step" = 'Worker delivery will retry',
  "notices" = ARRAY['Inngest could not confirm delivery. Automatic retry is scheduled.']
  WHERE "status" = 'failed' AND "step" = 'Worker delivery failed';--> statement-breakpoint
UPDATE "discovery_runs" SET "next_delivery_at" = NULL WHERE "status" <> 'queued';
