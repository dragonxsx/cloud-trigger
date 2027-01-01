import { type JobSpecInput, JobSpec, createJob, newJobId } from '@cloud-trigger/core';

import type { JobDto } from '../../lib/api';

export const jobDto = (spec: Partial<JobSpecInput> = {}): JobDto => {
  const now = new Date('2026-01-01T00:00:00Z');
  const job = createJob({
    id: newJobId(),
    spec: JobSpec.parse({
      name: 'Sync orders',
      trigger: { type: 'cron', config: { expression: '0 9 * * *' } },
      target: { type: 'http', config: { url: 'https://example.com' } },
      ...spec,
    }),
    nextFireAt: now,
    now,
  });

  return {
    ...job,
    slaBreachedAt: null,
    schedule: {
      ...job.schedule,
      nextFireAt: now.toISOString(),
      lastFiredAt: null,
      lastSuccessAt: null,
      successDeadline: null,
    },
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
};
