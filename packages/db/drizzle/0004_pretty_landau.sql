CREATE TABLE "people_search_results" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"evidence_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"title" text,
	"location" text,
	"source_url" text NOT NULL,
	"confidence" real NOT NULL,
	"relevance" real NOT NULL,
	CONSTRAINT "people_search_results_run_person_unique" UNIQUE("run_id","person_id"),
	CONSTRAINT "people_search_results_confidence_range" CHECK ("people_search_results"."confidence" between 0 and 1),
	CONSTRAINT "people_search_results_relevance_range" CHECK ("people_search_results"."relevance" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "people_search_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"opportunity_id" uuid NOT NULL,
	"request_key" text,
	"request_hash" text NOT NULL,
	"criteria_json" jsonb NOT NULL,
	"sources_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"plan_ready" boolean DEFAULT false NOT NULL,
	"status" "discovery_status" DEFAULT 'queued' NOT NULL,
	"step" text DEFAULT 'Waiting for the people finder worker' NOT NULL,
	"scanned_sources" integer[] DEFAULT '{}' NOT NULL,
	"notices" text[] DEFAULT '{}' NOT NULL,
	"delivered_at" timestamp with time zone,
	"delivery_attempts" integer DEFAULT 0 NOT NULL,
	"last_delivery_attempt_at" timestamp with time zone,
	"next_delivery_at" timestamp with time zone DEFAULT now(),
	CONSTRAINT "people_search_runs_request_unique" UNIQUE("workspace_id","user_id","request_key")
);
--> statement-breakpoint
ALTER TABLE "people_search_results" ADD CONSTRAINT "people_search_results_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_search_results" ADD CONSTRAINT "people_search_results_run_id_people_search_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."people_search_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_search_results" ADD CONSTRAINT "people_search_results_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_search_results" ADD CONSTRAINT "people_search_results_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_search_runs" ADD CONSTRAINT "people_search_runs_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_search_runs" ADD CONSTRAINT "people_search_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people_search_runs" ADD CONSTRAINT "people_search_runs_opportunity_id_opportunities_id_fk" FOREIGN KEY ("opportunity_id") REFERENCES "public"."opportunities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "people_search_runs_delivery_due_idx" ON "people_search_runs" USING btree ("status","next_delivery_at");