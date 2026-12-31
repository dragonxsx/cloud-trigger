import type { Persistence } from '@cloud-trigger/core';
import type { JobService } from '@cloud-trigger/engine';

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
      const results = await jobService.replayMany(input.ids);
      const replayed = results.flatMap(({ runId, newRunId }) =>
        newRunId === null ? [] : [{ runId, newRunId }],
      );
      const failed = results.flatMap(({ runId, error }) =>
        error === null ? [] : [{ runId, error }],
      );
      if (replayed.length > 0) {
        context.audit.succeeded({ details: { replayed, failed } });
      } else {
        context.audit.failed(
          { code: 'CONFLICT', message: 'None of the runs could be replayed' },
          { details: { replayed, failed } },
        );
      }

      return { results };
    }),

    acknowledge: runs.acknowledge.handler(async ({ input, context }) => {
      const acknowledged = await jobService.acknowledge(input.ids);
      if (acknowledged > 0) {
        context.audit.succeeded({ details: { runIds: input.ids, acknowledged } });
      } else {
        context.audit.skip();
      }

      return { acknowledged };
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
