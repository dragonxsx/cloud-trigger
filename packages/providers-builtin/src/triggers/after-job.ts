import { defineEventTrigger } from '@cloud-trigger/core';
import { z } from 'zod';

import { outcomeMatches, outcomesSchema } from './outcomes.js';

export const AfterJobConfig = z.object({
  jobId: z
    .uuidv7()
    .meta({ title: 'Upstream job', widget: 'job', description: 'Runs when this job finishes.' }),
  on: outcomesSchema('Which upstream outcomes start a run. "failed" includes timeouts.'),
});

export const afterJobTrigger = defineEventTrigger({
  type: 'after_job',
  displayName: 'After another job',
  description: 'Runs when an upstream job finishes. The parent run is available as {{ parent }}.',
  configSchema: AfterJobConfig,
  matches: (config, event) =>
    event.kind === 'run_finished' &&
    event.jobId === config.jobId &&
    outcomeMatches(config.on, event.status),
  upstream: (config) => [{ jobId: config.jobId, path: 'jobId' }],
  describe: (config) => `After job ${config.jobId.slice(-8)} ${config.on.join(' or ')}`,
});
