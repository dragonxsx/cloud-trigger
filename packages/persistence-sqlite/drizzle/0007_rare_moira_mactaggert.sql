ALTER TABLE `run_metrics` ADD `error_message` text;--> statement-breakpoint
ALTER TABLE `runs` ADD `failure_key` text;--> statement-breakpoint
CREATE INDEX `runs_failure_groups` ON `runs` (`status`,`acknowledged_at`,`job_id`,`failure_key`,`id`);--> statement-breakpoint
UPDATE `runs` SET `failure_key` = CASE
	WHEN COALESCE(json_extract(`doc`, '$.result.error.code'), '') = '' THEN 'unknown'
	ELSE substr(json_extract(`doc`, '$.result.error.code'), 1, 200) || COALESCE(':' || json_extract(`doc`, '$.result.statusCode'), '')
END
WHERE `status` IN ('failed', 'timed_out');
