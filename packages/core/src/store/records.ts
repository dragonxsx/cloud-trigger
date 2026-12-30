import type { ConnectionSpec } from '../domain/connection.js';
import type { EnvironmentSpec } from '../domain/environment.js';
import { JobSpec } from '../domain/job.js';
import type { NotificationDelivery } from '../domain/notification.js';
import type { RunStatus } from '../domain/run.js';
import type { WorkflowRun } from '../domain/workflow-run.js';
import type { Workflow } from '../domain/workflow.js';
import type { GroupUpdate } from '../ports/groups.js';
import type { WorkflowChange, WorkflowScheduleBasis } from '../ports/workflows.js';

export const SUCCESS_LIKE_STATUSES: readonly RunStatus[] = ['succeeded', 'cancelled', 'skipped'];
export const FAILURE_LIKE_STATUSES: readonly RunStatus[] = ['failed', 'timed_out'];

export const pruneGroups = (keep: {
  readonly succeeded: number;
  readonly failed: number;
}): readonly (readonly [readonly RunStatus[], number])[] => [
  [SUCCESS_LIKE_STATUSES, keep.succeeded],
  [FAILURE_LIKE_STATUSES, keep.failed],
];

export type OverlapSlot = 'exec' | 'buffer';
export const overlapSlotKey = (jobId: string, slot: OverlapSlot): string => `${jobId}:${slot}`;

export const AUTO_PAUSE_REASON = {
  prefix: 'Auto-paused after ',
  suffix: ' consecutive failures',
} as const;

export const autoPauseReason = (
  before: { readonly pausedReason: string | null; readonly consecutiveFailures: number },
  pauseAfter: number | undefined,
): string | null => {
  const failures = before.consecutiveFailures + 1;

  return pauseAfter !== undefined && before.pausedReason === null && failures >= pauseAfter
    ? `${AUTO_PAUSE_REASON.prefix}${failures}${AUTO_PAUSE_REASON.suffix}`
    : null;
};

const SPEC_FIELDS: ReadonlySet<string> = new Set(Object.keys(JobSpec.shape));

export const userEditableJobFields = (
  spec: Readonly<Record<string, unknown>>,
): Record<string, unknown> =>
  Object.fromEntries(Object.entries(spec).filter(([key]) => SPEC_FIELDS.has(key)));

export const groupUpdateFields = (update: GroupUpdate, expectedVersion: number) => ({
  ...update.spec,
  ...(update.connectionRefs && { connectionRefs: [...update.connectionRefs] }),
  updatedAt: update.updatedAt,
  version: expectedVersion + 1,
});

export const connectionUpdateFields = (
  update: { readonly spec: ConnectionSpec; readonly updatedAt: Date },
  expectedVersion: number,
) => ({ ...update.spec, updatedAt: update.updatedAt, version: expectedVersion + 1 });

export const environmentUpdateFields = (
  update: { readonly spec: EnvironmentSpec; readonly updatedAt: Date },
  expectedVersion: number,
) => ({ ...update.spec, updatedAt: update.updatedAt, version: expectedVersion + 1 });

export const workflowChangeFields = (change: WorkflowChange, expectedVersion: number) => ({
  ...change.spec,
  inlineJobIds: { ...change.inlineJobIds },
  ...(change.nextFireAt !== undefined && { nextFireAt: change.nextFireAt }),
  updatedAt: change.updatedAt,
  version: expectedVersion + 1,
});

export const scheduleMovedSince = (
  current: Pick<Workflow, 'nextFireAt' | 'fireCount'>,
  basedOn: WorkflowScheduleBasis | undefined,
): boolean =>
  basedOn !== undefined &&
  (current.fireCount !== basedOn.fireCount ||
    current.nextFireAt?.getTime() !== basedOn.nextFireAt?.getTime());

export const savedWorkflowRun = (next: WorkflowRun, expectedVersion: number): WorkflowRun => ({
  ...next,
  version: expectedVersion + 1,
});

export interface WorkflowRunIndex {
  readonly hasQueued: boolean;
  readonly approvalDeadline: Date | null;
}

export const workflowRunIndex = (run: WorkflowRun): WorkflowRunIndex => {
  const states = Object.values(run.nodes);
  const deadlines = states.flatMap((state) =>
    state.status === 'waiting_approval' && state.deadline !== null
      ? [state.deadline.getTime()]
      : [],
  );

  return {
    hasQueued: run.status === 'running' && states.some((state) => state.status === 'queued'),
    approvalDeadline:
      run.status === 'running' && deadlines.length > 0 ? new Date(Math.min(...deadlines)) : null,
  };
};

export const failedDeliveryFields = (
  claimed: NotificationDelivery,
  p: { readonly error: string; readonly retryAt: Date | null; readonly now: Date },
) => ({
  status: p.retryAt ? ('pending' as const) : ('failed' as const),
  availableAt: p.retryAt ?? claimed.availableAt,
  lastError: p.error,
  updatedAt: p.now,
});

export const AUTH_SETTINGS_ID = 'auth';

export const normalizeUsername = (username: string): string => username.toLowerCase();
