import type { JobDto } from './api';

export const isHeld = (job: Pick<JobDto, 'heldBy'>): boolean => job.heldBy.length > 0;

export const isHalted = (job: Pick<JobDto, 'enabled' | 'pausedReason'>): boolean =>
  !job.enabled || job.pausedReason !== null;

export const needsExplaining = (
  job: Pick<JobDto, 'enabled' | 'pausedReason' | 'schedule' | 'slaBreachedAt'>,
): boolean => isHalted(job) || job.schedule.consecutiveFailures > 0 || job.slaBreachedAt !== null;
