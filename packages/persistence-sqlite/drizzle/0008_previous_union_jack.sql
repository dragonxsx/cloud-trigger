CREATE TABLE `workflow_connections` (
	`workflow_id` text NOT NULL,
	`connection_key` text NOT NULL,
	`endpoint_key` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workflow_connections_workflow` ON `workflow_connections` (`workflow_id`,`connection_key`,`endpoint_key`);--> statement-breakpoint
CREATE INDEX `workflow_connections_connection` ON `workflow_connections` (`connection_key`,`endpoint_key`);--> statement-breakpoint
CREATE TABLE `workflow_upstreams` (
	`workflow_id` text NOT NULL,
	`upstream_id` text NOT NULL,
	PRIMARY KEY(`workflow_id`, `upstream_id`)
);
--> statement-breakpoint
CREATE INDEX `workflow_upstreams_upstream` ON `workflow_upstreams` (`upstream_id`);--> statement-breakpoint
ALTER TABLE `jobs` ADD `held` integer;--> statement-breakpoint
CREATE INDEX `jobs_held` ON `jobs` (`held`) WHERE "jobs"."held" IS NOT NULL;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `handoff_pending` integer;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `parent_run_id` text;--> statement-breakpoint
CREATE INDEX `workflow_runs_parent` ON `workflow_runs` (`parent_run_id`,`status`) WHERE "workflow_runs"."parent_run_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `workflow_runs_handoff` ON `workflow_runs` (`handoff_pending`) WHERE "workflow_runs"."handoff_pending" IS NOT NULL;--> statement-breakpoint
ALTER TABLE `workflows` ADD `event_source` text;--> statement-breakpoint
ALTER TABLE `workflows` ADD `expanded_from` text;--> statement-breakpoint
CREATE INDEX `workflows_event_source` ON `workflows` (`event_source`) WHERE "workflows"."event_source" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `workflows_expanded_from` ON `workflows` (`expanded_from`) WHERE "workflows"."expanded_from" IS NOT NULL;