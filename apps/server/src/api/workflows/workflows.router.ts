import type { WorkflowRun } from '@cloud-trigger/core';
import type { InlineJobChange, JobService, WorkflowService } from '@cloud-trigger/engine';

import type { AuditTrail } from '../../audit/api-audit.js';
import type { AuditSnapshots } from '../../audit/snapshots.js';
import { type Api, toApiError } from '../shared/api.js';
import type { JobRedactor } from '../shared/redaction.js';

export interface WorkflowsRouterDeps {
  readonly api: Api;
  readonly workflowService: WorkflowService;
  readonly jobService: JobService;
  readonly redactor: JobRedactor;
  readonly snapshots: AuditSnapshots;
}

const withInlineJobs = async <T>(
  audit: AuditTrail,
  save: (applied: InlineJobChange[]) => Promise<T>,
  saved: (result: T) => boolean,
  inlineJobs: InlineJobChange[] = [],
): Promise<T> => {
  let complete = false;
  try {
    const result = await save(inlineJobs);
    complete = saved(result);

    return result;
  } finally {
    if (inlineJobs.length > 0) {
      audit.describe({ details: { inlineJobs, ...(!complete && { partial: true }) } });
    }
  }
};

const withoutEventBody = (run: WorkflowRun): WorkflowRun => ({
  ...run,
  event: run.event && { ...run.event, body: '' },
});

export const workflowsHandlers = ({
  api,
  workflowService,
  jobService,
  redactor,
  snapshots,
}: WorkflowsRouterDeps) => {
  const workflows = api.workflows;
  const redact = redactor.redactWorkflow.bind(redactor);
  const redactRun = redactor.redactWorkflowRun.bind(redactor);

  return {
    list: workflows.list.handler(async ({ input }) => {
      const page = await workflowService.list(input);

      return { items: page.items.map(redact), nextCursor: page.nextCursor, total: page.total };
    }),

    get: workflows.get.handler(async ({ input, errors }) => {
      const found = await workflowService.get(input.id);
      if (found.isErr()) {
        throw toApiError(errors, found.error);
      }

      return redact(found.value);
    }),

    create: workflows.create.handler(async ({ input, context, errors }) => {
      const created = await withInlineJobs(
        context.audit,
        (applied) => workflowService.create(input, applied),
        (result) => result.isOk(),
      );
      if (created.isErr()) {
        throw toApiError(errors, created.error);
      }

      context.audit.succeeded({
        resource: { id: created.value.id, name: created.value.name },
        changes: snapshots.workflow(undefined, created.value),
      });

      return redact(created.value);
    }),

    createFromJob: workflows.createFromJob.handler(async ({ input, context, errors }) => {
      const before = await jobService.get(input.jobId);
      const workflow = before
        ? redactor.restoreWorkflowFromJob(input.workflow, input.step, before)
        : input.workflow;
      const created = await withInlineJobs(
        context.audit,
        (applied) => workflowService.createFromJob({ ...input, workflow }, applied),
        (result) => result.isOk(),
      );
      if (created.isErr()) {
        throw toApiError(errors, created.error);
      }

      context.audit.succeeded({
        resource: { id: created.value.id, name: created.value.name },
        changes: snapshots.workflow(undefined, created.value),
      });
      context.audit.also({
        action: 'job.update',
        resourceType: 'job',
        resource: { id: input.jobId, name: before?.name ?? null },
        changes: snapshots.job(before, await jobService.get(input.jobId)),
        details: { workflowId: created.value.id },
      });

      return redact(created.value);
    }),

    update: workflows.update.handler(async ({ input, context, errors }) => {
      const { id, expectedVersion, ...spec } = input;
      const previous = await workflowService.get(id);
      if (previous.isErr()) {
        throw toApiError(errors, previous.error);
      }
      context.audit.describe({ resource: { name: previous.value.name } });
      const updated = await withInlineJobs(
        context.audit,
        (applied) =>
          workflowService.update(
            id,
            redactor.restoreWorkflow(spec, previous.value),
            expectedVersion,
            applied,
          ),
        (result) => result.isOk(),
      );
      if (updated.isErr()) {
        throw toApiError(errors, updated.error);
      }

      context.audit.succeeded({ changes: snapshots.workflow(previous.value, updated.value) });

      return redact(updated.value);
    }),

    delete: workflows.delete.handler(async ({ input, context }) => {
      const previous = (await workflowService.get(input.id)).unwrapOr(undefined);
      context.audit.describe({ resource: { name: previous?.name ?? null } });
      const inlineJobs: InlineJobChange[] = [];
      const deleted = await withInlineJobs(
        context.audit,
        (applied) => workflowService.delete(input.id, applied),
        (done) => done,
        inlineJobs,
      );
      if (deleted) {
        context.audit.succeeded({ changes: snapshots.workflow(previous, undefined) });
      } else if (inlineJobs.length > 0) {
        context.audit.failed({
          code: 'CONFLICT',
          message: 'The workflow was deleted by another request after its inline jobs were removed',
        });
      } else {
        context.audit.skip();
      }

      return { deleted };
    }),

    run: workflows.run.handler(async ({ input, context, errors }) => {
      const started = await workflowService.start(input.id);
      if (started.isErr()) {
        throw toApiError(errors, started.error);
      }

      context.audit.succeeded({
        resource: { name: started.value.workflowName },
        details: { workflowRunId: started.value.id },
      });

      return redactRun(started.value);
    }),
  };
};

export const workflowRunsHandlers = ({ api, workflowService, redactor }: WorkflowsRouterDeps) => {
  const runs = api.workflowRuns;
  const redactRun = redactor.redactWorkflowRun.bind(redactor);

  return {
    list: runs.list.handler(async ({ input }) => {
      const page = await workflowService.listRuns(input);

      return {
        items: page.items.map((run) => redactRun(withoutEventBody(run))),
        nextCursor: page.nextCursor,
        total: page.total,
      };
    }),

    get: runs.get.handler(async ({ input, errors }) => {
      const found = await workflowService.getRun(input.id);
      if (found.isErr()) {
        throw toApiError(errors, found.error);
      }

      return redactRun(found.value);
    }),

    approve: runs.approve.handler(async ({ input, errors, context }) => {
      context.audit.describe({ details: { node: input.node, reason: input.reason ?? null } });
      const decided = await workflowService.decide(input.id, input.node, {
        approved: true,
        by: context.principal.subject,
        reason: input.reason,
      });
      if (decided.isErr()) {
        throw toApiError(errors, decided.error);
      }

      context.audit.succeeded({ resource: { name: decided.value.workflowName } });

      return redactRun(decided.value);
    }),

    reject: runs.reject.handler(async ({ input, errors, context }) => {
      context.audit.describe({ details: { node: input.node, reason: input.reason ?? null } });
      const decided = await workflowService.decide(input.id, input.node, {
        approved: false,
        by: context.principal.subject,
        reason: input.reason,
      });
      if (decided.isErr()) {
        throw toApiError(errors, decided.error);
      }

      context.audit.succeeded({ resource: { name: decided.value.workflowName } });

      return redactRun(decided.value);
    }),

    cancel: runs.cancel.handler(async ({ input, context, errors }) => {
      const cancelled = await workflowService.cancel(input.id);
      if (cancelled.isErr()) {
        throw toApiError(errors, cancelled.error);
      }

      context.audit.succeeded({ resource: { name: cancelled.value.workflowName } });

      return redactRun(cancelled.value);
    }),
  };
};

export class WorkflowsRouter {
  constructor(
    readonly workflows: ReturnType<typeof workflowsHandlers>,
    readonly workflowRuns: ReturnType<typeof workflowRunsHandlers>,
  ) {}
}
