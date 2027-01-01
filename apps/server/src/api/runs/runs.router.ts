import type { Persistence } from '@cloud-trigger/core';
import type { FailureGroupSelection, JobService } from '@cloud-trigger/engine';

import { type Api, toApiError } from '../shared/api.js';
import type { JobRedactor } from '../shared/redaction.js';
import type { RunEvents } from './run-events.js';

export interface RunsRouterDeps {
  readonly api: Api;
  readonly persistence: Persistence;
  readonly jobService: JobService;
  readonly runEvents: RunEvents;
  readonly redactor: JobRedactor;
}

const MAX_AUDITED_RUNS = 100;

const auditedGroups = (groups: readonly FailureGroupSelection[]) =>
  groups.length === 0
    ? {}
    : {
        groups: groups.map(({ jobId, failureKey, finishedTo }) => ({
          jobId,
          failureKey,
          finishedTo: finishedTo.toISOString(),
        })),
      };

export const runsHandlers = ({
  api,
  persistence,
  jobService,
  runEvents,
  redactor,
}: RunsRouterDeps) => {
  const runs = api.runs;

  return {
    list: runs.list.handler(async ({ input }) => {
      const page = await persistence.runs.list(input);

      return { items: [...page.items], nextCursor: page.nextCursor, total: page.total };
    }),

    failures: runs.failures.handler(async ({ input }) => {
      const asOf = new Date();
      const page = await persistence.runs.failureGroups(input);

      return { items: [...page.items], nextCursor: page.nextCursor, total: page.total, asOf };
    }),

    get: runs.get.handler(async ({ input, errors }) => {
      const run = await persistence.runs.get(input.id);
      if (!run) {
        throw errors.NOT_FOUND({ message: `Run ${input.id} not found` });
      }

      return run;
    }),

    cancel: runs.cancel.handler(async ({ input, context, errors }) => {
      const result = await jobService.cancelRun(input.id);
      if (result.isErr()) {
        throw toApiError(errors, result.error);
      }

      context.audit.succeeded({
        resource: { name: result.value.jobName },
        details: { jobId: result.value.jobId },
      });

      return result.value;
    }),

    replay: runs.replay.handler(async ({ input, context, errors }) => {
      const result = await jobService.replay(input.id);
      if (result.isErr()) {
        throw toApiError(errors, result.error);
      }

      const { id, jobId, jobName } = result.value;
      context.audit.succeeded({ resource: { name: jobName }, details: { jobId, newRunId: id } });

      return result.value;
    }),

    replayMany: runs.replayMany.handler(async ({ input, context }) => {
      const { results, remaining } = await jobService.replayMany(input);
      const replayed = results.flatMap(({ runId, newRunId }) =>
        newRunId === null ? [] : [{ runId, newRunId }],
      );
      const failed = results.flatMap(({ runId, error }) =>
        error === null ? [] : [{ runId, error }],
      );
      const details = {
        ...auditedGroups(input.groups),
        replayedCount: replayed.length,
        failedCount: failed.length,
        remaining,
        replayed: replayed.slice(0, MAX_AUDITED_RUNS),
        failed: failed.slice(0, MAX_AUDITED_RUNS),
      };
      if (replayed.length > 0) {
        context.audit.succeeded({ details });
      } else if (failed.length > 0) {
        context.audit.failed(
          { code: 'CONFLICT', message: 'None of the runs could be replayed' },
          { details },
        );
      } else {
        context.audit.skip();
      }

      return { results: [...results], remaining };
    }),

    acknowledge: runs.acknowledge.handler(async ({ input, context }) => {
      const { acknowledged, remaining } = await jobService.acknowledge(input);
      if (acknowledged > 0) {
        context.audit.succeeded({
          details: {
            ...auditedGroups(input.groups),
            runIds: input.ids,
            acknowledged,
            remaining,
          },
        });
      } else {
        context.audit.skip();
      }

      return { acknowledged, remaining };
    }),

    notifications: runs.notifications.handler(async ({ input }) => {
      const deliveries = await persistence.outbox.listByRun(input.id);

      return deliveries.map((d) => redactor.redactDelivery(d));
    }),

    stream: runs.stream.handler(async function* ({ input, signal }) {
      for await (const run of runEvents.subscribe('run', { signal })) {
        if (input.jobId === undefined || run.jobId === input.jobId) {
          yield run;
        }
      }
    }),
  };
};

export class RunsRouter {
  constructor(readonly handlers: ReturnType<typeof runsHandlers>) {}
}
