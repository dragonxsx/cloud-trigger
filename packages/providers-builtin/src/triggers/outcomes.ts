import { z } from 'zod';

const Outcome = z.enum(['succeeded', 'failed', 'any']);
type Outcome = z.output<typeof Outcome>;

export const outcomesSchema = (description: string) =>
  z.array(Outcome).min(1).default(['succeeded']).describe(description);

export const outcomeMatches = (
  outcomes: readonly Outcome[],
  status: 'succeeded' | 'failed' | 'timed_out',
): boolean =>
  outcomes.some(
    (on) =>
      on === 'any' ||
      (on === 'succeeded' && status === 'succeeded') ||
      (on === 'failed' && (status === 'failed' || status === 'timed_out')),
  );
