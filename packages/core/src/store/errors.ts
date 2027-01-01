import type { ConnectionInUseError } from '../ports/connections.js';
import type { EnvironmentInUseError } from '../ports/environments.js';
import type { ConflictError } from '../ports/groups.js';
import type { StaleClaimError } from '../ports/jobs.js';
import type { StaleRunError } from '../ports/runs.js';
import type { DomainError, NotFoundError, VersionConflictError } from '../shared/errors.js';

export type StoredEntity = 'Job' | 'Group' | 'Workflow' | 'User' | 'Connection' | 'Environment';

export const notFound = (entity: StoredEntity, id: string): NotFoundError => ({
  code: 'not_found',
  message: `${entity} ${id} not found`,
});

export const versionConflict = (entity: StoredEntity, id: string): VersionConflictError => ({
  code: 'version_conflict',
  message: `${entity} ${id} was modified concurrently`,
});

export const nameTaken = (
  entity: 'group' | 'user' | 'connection' | 'environment',
  name: string,
): ConflictError => ({
  code: 'conflict',
  message: `A ${entity} named "${name}" already exists`,
});

const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;

export const connectionInUse = (
  key: string,
  users: {
    readonly jobIds: readonly string[];
    readonly groupIds?: readonly string[];
    readonly workflowIds?: readonly string[];
    readonly deliveryIds?: readonly string[];
  },
): ConnectionInUseError => {
  const groupIds = users.groupIds ?? [];
  const workflowIds = users.workflowIds ?? [];
  const deliveryIds = users.deliveryIds ?? [];
  const parts = [
    ...(users.jobIds.length > 0 ? [counted(users.jobIds.length, 'job')] : []),
    ...(groupIds.length > 0 ? [counted(groupIds.length, 'group')] : []),
    ...(workflowIds.length > 0 ? [counted(workflowIds.length, 'workflow')] : []),
    ...(deliveryIds.length > 0 ? [counted(deliveryIds.length, 'queued notification')] : []),
  ];

  return {
    code: 'connection_in_use',
    message: `Connection ${key} is used by ${parts.join(' and ')}`,
    jobIds: users.jobIds,
    groupIds,
    workflowIds,
    deliveryIds,
  };
};

export const environmentInUse = (
  key: string,
  users: Omit<EnvironmentInUseError, 'code' | 'message'>,
): EnvironmentInUseError => {
  const parts = [
    ...(users.jobIds.length > 0 ? [counted(users.jobIds.length, 'job')] : []),
    ...(users.groupIds.length > 0 ? [counted(users.groupIds.length, 'group')] : []),
    ...(users.workflowIds.length > 0 ? [counted(users.workflowIds.length, 'workflow')] : []),
    ...(users.connectionKeys.length > 0
      ? [counted(users.connectionKeys.length, 'connection overlay')]
      : []),
  ];

  return {
    code: 'environment_in_use',
    message: `Environment ${key} is used by ${parts.join(' and ')}`,
    ...users,
  };
};

export const setupAlreadyCompleted = (): ConflictError => ({
  code: 'conflict',
  message: 'Setup has already been completed',
});

export const authSettingsConflict = (): VersionConflictError => ({
  code: 'version_conflict',
  message: 'Sign-in settings were modified concurrently',
});

export const apiKeyExists = (): ConflictError => ({
  code: 'conflict',
  message: 'That API key already exists',
});

export const duplicateRun = (run: {
  readonly id: string;
  readonly idempotencyKey: string | null;
}): DomainError<'duplicate_run'> => ({
  code: 'duplicate_run',
  message: `Run with key ${run.idempotencyKey ?? run.id} exists`,
});

export const staleRun = (id: string): StaleRunError => ({
  code: 'stale_run',
  message: `Run ${id} changed since it was read`,
});

export const bufferFull = (jobId: string): DomainError<'buffer_full'> => ({
  code: 'buffer_full',
  message: `Job ${jobId} already has a buffered run`,
});

export const staleClaim = (jobId: string): StaleClaimError => ({
  code: 'stale_claim',
  message: `Lost the scheduler claim on job ${jobId}`,
});

export const duplicateWorkflowRun = (run: {
  readonly id: string;
  readonly idempotencyKey: string | null;
}): DomainError<'duplicate_run'> => ({
  code: 'duplicate_run',
  message: `Workflow run ${run.idempotencyKey ?? run.id} exists`,
});

export const staleWorkflowRun = (id: string): DomainError<'stale_run'> => ({
  code: 'stale_run',
  message: `Workflow run ${id} changed concurrently`,
});
