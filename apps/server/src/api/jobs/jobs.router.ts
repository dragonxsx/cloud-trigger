import type { AuditAction, Persistence, Workflow } from '@cloud-trigger/core';
import {
  type ConnectionExtractor,
  DEFAULT_PAUSE_REASON,
  type JobChange,
  type JobService,
  type JobTransfer,
} from '@cloud-trigger/engine';

import type { AuditTrail } from '../../audit/api-audit.js';
import type { AuditSnapshots } from '../../audit/snapshots.js';
import { type Api, type ErrorFactories, toApiError } from '../shared/api.js';
import type { JobRedactor } from '../shared/redaction.js';
import { fromYaml, toYaml } from './transfer.js';

export interface JobsRouterDeps {
  readonly api: Api;
  readonly persistence: Persistence;
  readonly jobService: JobService;
  readonly jobTransfer: JobTransfer;
  readonly connectionExtractor: ConnectionExtractor;
  readonly redactor: JobRedactor;
  readonly snapshots: AuditSnapshots;
}

const workflowSummary = ({ id, name, enabled }: Workflow) => ({ id, name, enabled });

export const jobsHandlers = ({
  api,
  persistence,
  jobService,
  jobTransfer,
  connectionExtractor,
  redactor,
  snapshots,
}: JobsRouterDeps) => {
  const jobs = api.jobs;
  const redact = redactor.redact.bind(redactor);

  const getOrThrow = async (
    id: Parameters<typeof jobService.get>[0],
    errors: Pick<ErrorFactories, 'NOT_FOUND'>,
  ) => {
    const job = await jobService.get(id);
    if (!job) {
      throw errors.NOT_FOUND({ message: `Job ${id} not found` });
    }

    return job;
  };

  const auditApplied = (audit: AuditTrail, { before, after }: JobChange) => {
    const job = after ?? before;
    const action: AuditAction = !before ? 'job.create' : after ? 'job.update' : 'job.delete';
    if (job) {
      audit.also({
        action,
        resourceType: 'job',
        resource: { id: job.id, name: job.name },
        changes: snapshots.job(before, after),
      });
    }
  };

  return {
    list: jobs.list.handler(async ({ input: { sort, order, ...query } }) => {
      const page = await persistence.jobs.list({
        ...query,
        sort: sort && { field: sort, order },
      });

      return { items: page.items.map(redact), nextCursor: page.nextCursor, total: page.total };
    }),

    tags: jobs.tags.handler(async () => [...(await persistence.jobs.tags())].toSorted()),

    get: jobs.get.handler(async ({ input, errors }) => redact(await getOrThrow(input.id, errors))),

    create: jobs.create.handler(async ({ input, context, errors }) => {
      const created = await jobService.create(input);
      if (created.isErr()) {
        throw toApiError(errors, created.error);
      }

      context.audit.succeeded({
        resource: { id: created.value.id, name: created.value.name },
        changes: snapshots.job(undefined, created.value),
      });

      return redact(created.value);
    }),

    update: jobs.update.handler(async ({ input, context, errors }) => {
      const { id, expectedVersion, ...spec } = input;
      const previous = await getOrThrow(id, errors);
      context.audit.describe({ resource: { name: previous.name } });
      const updated = await jobService.update(
        id,
        redactor.restore(spec, previous),
        expectedVersion,
      );
      if (updated.isErr()) {
        throw toApiError(errors, updated.error);
      }

      context.audit.succeeded({ changes: snapshots.job(previous, updated.value) });

      return redact(updated.value);
    }),

    backfill: jobs.backfill.handler(async ({ input, context, errors }) => {
      const { id, ...range } = input;
      const job = await jobService.get(id);
      context.audit.describe({ resource: { name: job?.name ?? null } });
      const result = await jobService.backfill(id, range);
      if (result.isErr()) {
        throw toApiError(errors, result.error);
      }

      const { created, duplicates, truncated } = result.value;
      if (range.dryRun || created.length === 0) {
        context.audit.skip();
      } else {
        context.audit.succeeded({
          details: {
            from: range.from.toISOString(),
            to: range.to.toISOString(),
            runs: created.length,
            duplicates,
            truncated,
          },
        });
      }

      return {
        ...result.value,
        fireTimes: [...result.value.fireTimes],
        created: [...result.value.created],
      };
    }),

    extractConnection: jobs.extractConnection.handler(async ({ input, context, errors }) => {
      const previous = await jobService.get(input.id);
      context.audit.describe({ resource: { name: previous?.name ?? null } });
      const result = await connectionExtractor.extract(input);
      if (result.isErr()) {
        throw toApiError(errors, result.error);
      }
      const { connection, job, similar, warnings } = result.value;
      if (result.value.dryRun) {
        context.audit.skip();
      } else {
        context.audit.also({
          action: 'connection.create',
          resourceType: 'connection',
          resource: { id: connection.key, name: connection.name },
          changes: snapshots.connection(undefined, connection),
        });
        context.audit.succeeded({
          changes: snapshots.job(previous, job),
          details: { connection: connection.key, slot: input.slot },
        });
      }

      return {
        ...result.value,
        connection: redactor.redactConnection(connection),
        job: redact(job),
        similar: [...similar],
        warnings: [...warnings],
      };
    }),

    export: jobs.export.handler(async ({ input, context }) => {
      const docs = await jobTransfer.export(input, redact);

      context.audit.succeeded({
        details: { jobs: docs.length, tag: input.tag ?? null, groupId: input.groupId ?? null },
      });

      return new File([toYaml(docs)], 'jobs.yaml', { type: 'application/yaml' });
    }),

    import: jobs.import.handler(async ({ input, context }) => {
      const { audit } = context;
      const { mode, dryRun } = input;
      const rejected = (issues: readonly { document: number; path: string }[]) =>
        audit.failed(
          {
            code: 'INVALID_CONFIG',
            message: `The import had ${issues.length} issue(s)`,
            paths: issues.map(({ document, path }) => `${document}:${path}`),
          },
          { details: { mode } },
        );
      if (dryRun) {
        audit.skip();
      }
      const parsed = fromYaml(input.yaml);
      if (parsed.issues.length > 0) {
        rejected(parsed.issues);

        return {
          dryRun,
          created: [],
          updated: [],
          unchanged: [],
          deleted: [],
          issues: parsed.issues,
        };
      }
      const applied: JobChange[] = [];
      try {
        const result = await jobTransfer.import(parsed.values, {
          mode,
          dryRun,
          restore: (next, previous) => redactor.restore(next, previous),
          applied,
        });
        if (result.issues.length > 0) {
          rejected(result.issues);
        } else {
          audit.succeeded({ details: { mode, unchanged: result.unchanged.length } });
        }

        return {
          dryRun: result.dryRun,
          created: [...result.created],
          updated: [...result.updated],
          unchanged: [...result.unchanged],
          deleted: [...result.deleted],
          issues: [...result.issues],
        };
      } finally {
        audit.describe({ details: { jobsWritten: applied.length } });
        for (const change of applied) {
          auditApplied(audit, change);
        }
      }
    }),

    explain: jobs.explain.handler(async ({ input, errors }) => {
      const result = await jobService.explain(input.id, input.at);
      if (result.isErr()) {
        throw toApiError(errors, result.error);
      }
      const { narrative, nextFireAt, decisions } = result.value;

      return { narrative: [...narrative], nextFireAt, decisions: [...decisions] };
    }),

    dependencies: jobs.dependencies.handler(async ({ input, errors }) => {
      await getOrThrow(input.id, errors);
      const summary = (job: {
        id: typeof input.id;
        name: string;
        enabled: boolean;
        pausedReason: string | null;
      }) => ({
        id: job.id,
        name: job.name,
        enabled: job.enabled,
        pausedReason: job.pausedReason,
      });
      const related = await jobService.dependencies(input.id);

      return {
        upstream: related.upstream.map(summary),
        downstream: related.downstream.map(summary),
        upstreamWorkflows: related.upstreamWorkflows.map(workflowSummary),
        downstreamWorkflows: related.downstreamWorkflows.map(workflowSummary),
      };
    }),

    delete: jobs.delete.handler(async ({ input, context, errors }) => {
      const previous = await jobService.get(input.id);
      context.audit.describe({ resource: { name: previous?.name ?? null } });
      const deleted = await jobService.delete(input.id);
      if (deleted.isErr()) {
        throw toApiError(errors, deleted.error);
      }

      if (deleted.value) {
        context.audit.succeeded({ changes: snapshots.job(previous, undefined) });
      } else {
        context.audit.skip();
      }

      return { deleted: deleted.value };
    }),

    validate: jobs.validate.handler(async ({ input, errors }) => {
      const validated = await jobService.validate(input);
      if (validated.isErr()) {
        throw toApiError(errors, validated.error);
      }

      return validated.value.preview;
    }),

    pause: jobs.pause.handler(async ({ input, context, errors }) => {
      const previous = await jobService.get(input.id);
      context.audit.describe({ resource: { name: previous?.name ?? null } });
      const paused = await jobService.pause(input.id, input.reason);
      if (paused.isErr()) {
        throw toApiError(errors, paused.error);
      }

      context.audit.succeeded({
        changes: snapshots.job(
          previous,
          previous && { ...previous, pausedReason: input.reason ?? DEFAULT_PAUSE_REASON },
        ),
      });

      return redact(await getOrThrow(input.id, errors));
    }),

    resume: jobs.resume.handler(async ({ input, context, errors }) => {
      const previous = await jobService.get(input.id);
      context.audit.describe({ resource: { name: previous?.name ?? null } });
      const resumed = await jobService.resume(input.id);
      if (resumed.isErr()) {
        throw toApiError(errors, resumed.error);
      }

      context.audit.succeeded({
        changes: snapshots.job(previous, previous && { ...previous, pausedReason: null }),
      });

      return redact(await getOrThrow(input.id, errors));
    }),

    run: jobs.run.handler(async ({ input, context, errors }) => {
      const run = await jobService.runNow(input.id, { idempotencyKey: input.idempotencyKey });
      if (run.isErr()) {
        throw toApiError(errors, run.error);
      }

      context.audit.succeeded({
        resource: { name: run.value.jobName },
        details: { runId: run.value.id },
      });

      return run.value;
    }),
  };
};

export class JobsRouter {
  constructor(readonly handlers: ReturnType<typeof jobsHandlers>) {}
}
