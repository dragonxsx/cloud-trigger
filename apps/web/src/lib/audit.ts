import { AuditAction, type AuditResourceType, AuditActorKind } from '@cloud-trigger/core';

import type { AuditEntryDto } from './api';

const ACTION_LABEL: Record<AuditAction, string> = {
  'job.create': 'Create job',
  'job.update': 'Edit job',
  'job.delete': 'Delete job',
  'job.pause': 'Pause job',
  'job.resume': 'Resume job',
  'job.auto_pause': 'Pause job automatically',
  'job.run': 'Run job',
  'job.backfill': 'Backfill job',
  'job.extract_connection': 'Extract connection from job',
  'job.import': 'Import jobs',
  'job.export': 'Export jobs',
  'run.cancel': 'Cancel run',
  'run.replay': 'Replay run',
  'run.acknowledge': 'Dismiss failed runs',
  'group.create': 'Create group',
  'group.update': 'Edit group',
  'group.delete': 'Delete group',
  'connection.create': 'Create connection',
  'connection.update': 'Edit connection',
  'connection.delete': 'Delete connection',
  'connection.test': 'Test connection',
  'environment.create': 'Create environment',
  'environment.update': 'Edit environment',
  'environment.delete': 'Delete environment',
  'workflow.create': 'Create workflow',
  'workflow.update': 'Edit workflow',
  'workflow.delete': 'Delete workflow',
  'workflow.run': 'Run workflow',
  'workflow_run.approve': 'Approve gate',
  'workflow_run.reject': 'Reject gate',
  'workflow_run.cancel': 'Cancel workflow run',
  'workflow_run.approval_timeout': 'Approval timeout',
  'auth.sign_in': 'Sign in',
  'auth.change_password': 'Change own password',
  'auth.setup': 'Finish setup',
  'auth_settings.update': 'Edit sign-in methods',
  'auth_settings.rotate_session_secret': 'Sign everyone out',
  'user.create': 'Create user',
  'user.update': 'Edit user',
  'user.delete': 'Delete user',
  'user.reset_password': 'Reset password',
  'api_key.create': 'Create API key',
  'api_key.revoke': 'Revoke API key',
  'calendar_token.issue': 'Issue calendar link',
  'audit_log.view': 'View audit log',
  'audit_log.suppressed': 'Leave out repeated rejections',
  'stored_secrets.reseal': 'Re-encrypt stored secrets',
};

export const actionLabel = (action: string): string => {
  const known = AuditAction.safeParse(action);

  return known.success ? ACTION_LABEL[known.data] : action;
};

export const RESOURCE_LABEL: Record<AuditResourceType, string> = {
  job: 'Job',
  run: 'Run',
  group: 'Group',
  connection: 'Connection',
  environment: 'Environment',
  workflow: 'Workflow',
  workflow_run: 'Workflow run',
  auth_settings: 'Sign-in methods',
  user: 'User',
  api_key: 'API key',
  calendar_token: 'Calendar link',
  audit_log: 'Audit log',
  stored_secrets: 'Stored secrets',
};

const ACTOR_KIND_LABEL: Record<AuditActorKind, string> = {
  user: 'User',
  oidc: 'SSO user',
  api_key: 'API key',
  anonymous: 'Not signed in',
  system: 'System',
  cli: 'Command line',
};

export const actorKindLabel = (kind: AuditActorKind): string => ACTOR_KIND_LABEL[kind];

export const ACTOR_KIND_OPTIONS = AuditActorKind.options.map((value) => ({
  value,
  label: ACTOR_KIND_LABEL[value],
}));

const ACTION_GROUP: Readonly<Record<string, string>> = {
  ...RESOURCE_LABEL,
  auth: 'Sign-in',
};

export const ACTION_OPTIONS = AuditAction.options.map((value) => ({
  value,
  label: ACTION_LABEL[value],
  group: ACTION_GROUP[value.split('.')[0] ?? ''] ?? 'Other',
}));

const DETAIL_PAGES: Partial<Record<AuditResourceType, string>> = {
  job: '/jobs/show',
  run: '/runs/show',
  group: '/groups/show',
  connection: '/connections/show',
  workflow: '/workflows/show',
  workflow_run: '/workflows/runs',
};

export const resourcePath = ({
  action,
  resource,
}: Pick<AuditEntryDto, 'action' | 'resource'>): string | undefined => {
  const page = DETAIL_PAGES[resource.type];

  return page === undefined || resource.id === null || action.endsWith('.delete')
    ? undefined
    : `${page}/${encodeURIComponent(resource.id)}`;
};

export const resourceTitle = ({ type, id, name }: AuditEntryDto['resource']): string | undefined =>
  name !== null && name !== '' ? name : (id ?? (type === 'user' ? 'Unknown account' : undefined));

export const formatValue = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value, null, 2);
