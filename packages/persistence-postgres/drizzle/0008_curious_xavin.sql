ALTER TABLE "run_metrics" ADD COLUMN "error_message" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "failure_key" text;--> statement-breakpoint
CREATE INDEX "runs_failure_groups" ON "runs" USING btree ("status","acknowledged_at","job_id","failure_key","id");--> statement-breakpoint
UPDATE "runs" SET "failure_key" = CASE
	WHEN COALESCE("failed"."result"->'error'->>'code', '') = '' THEN 'unknown'
	ELSE left("failed"."result"->'error'->>'code', 200) || COALESCE(':' || ("failed"."result"->>'statusCode'), '')
END
FROM (
	SELECT "id", (CASE jsonb_typeof("doc") WHEN 'string' THEN ("doc" #>> '{}')::jsonb ELSE "doc" END)->'result' AS "result"
	FROM "runs" WHERE "status" IN ('failed', 'timed_out')
) AS "failed"
WHERE "runs"."id" = "failed"."id";
