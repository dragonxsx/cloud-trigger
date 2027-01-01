import { z } from 'zod';

export const AFTER_JOB = 'after_job';

export const CHAIN_TRIGGERS: ReadonlySet<string> = new Set([AFTER_JOB, 'after_workflow']);

export const AfterJobOutcomes = z.object({
  type: z.literal(AFTER_JOB),
  config: z.object({
    on: z.array(z.enum(['succeeded', 'failed', 'any'])).default(['succeeded']),
  }),
});
