CREATE TABLE "workflow_connections" (
	"workflow_id" text NOT NULL,
	"connection_key" text NOT NULL,
	"endpoint_key" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workflow_upstreams" (
	"workflow_id" text NOT NULL,
	"upstream_id" text NOT NULL,
	CONSTRAINT "workflow_upstreams_workflow_id_upstream_id_pk" PRIMARY KEY("workflow_id","upstream_id")
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "held" integer;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "handoff_pending" integer;--> statement-breakpoint
ALTER TABLE "workflow_runs" ADD COLUMN "parent_run_id" text;--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "event_source" text;--> statement-breakpoint
ALTER TABLE "workflows" ADD COLUMN "expanded_from" text;--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_connections_workflow" ON "workflow_connections" USING btree ("workflow_id","connection_key","endpoint_key");--> statement-breakpoint
CREATE INDEX "workflow_connections_connection" ON "workflow_connections" USING btree ("connection_key","endpoint_key");--> statement-breakpoint
CREATE INDEX "workflow_upstreams_upstream" ON "workflow_upstreams" USING btree ("upstream_id");--> statement-breakpoint
CREATE INDEX "jobs_held" ON "jobs" USING btree ("held") WHERE "jobs"."held" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "workflow_runs_parent" ON "workflow_runs" USING btree ("parent_run_id","status") WHERE "workflow_runs"."parent_run_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "workflow_runs_handoff" ON "workflow_runs" USING btree ("handoff_pending") WHERE "workflow_runs"."handoff_pending" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "workflows_event_source" ON "workflows" USING btree ("event_source") WHERE "workflows"."event_source" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "workflows_expanded_from" ON "workflows" USING btree ("expanded_from") WHERE "workflows"."expanded_from" IS NOT NULL;