import { v7 as uuidv7 } from 'uuid';
import { z } from 'zod';

export const AuditEntryId = z.uuidv7().brand<'AuditEntryId'>();
export type AuditEntryId = z.output<typeof AuditEntryId>;

export const newAuditEntryId = (at: Date, seq: number): AuditEntryId =>
  AuditEntryId.parse(uuidv7({ msecs: at.getTime(), seq }));

const NO_RANDOMNESS = new Uint8Array(16);

export const lowestAuditEntryId = (at: Date): AuditEntryId =>
  AuditEntryId.parse(
    uuidv7({ msecs: Math.max(0, at.getTime()), seq: 0, random: NO_RANDOMNESS.slice() }),
  );

export const AuditResourceType = z.enum([
  'job',
  'run',
  'group',
  'connection',
  'environment',
  'workflow',
  'workflow_run',
  'auth_settings',
  'user',
  'api_key',
  'calendar_token',
  'audit_log',
  'stored_secrets',
]);
export type AuditResourceType = z.output<typeof AuditResourceType>;

export const AuditAction = z.enum([
  'job.create',
  'job.update',
  'job.delete',
  'job.pause',
  'job.resume',
  'job.auto_pause',
  'job.run',
  'job.backfill',
  'job.extract_connection',
  'job.import',
  'job.export',
  'run.cancel',
  'run.replay',
  'run.acknowledge',
  'group.create',
  'group.update',
  'group.delete',
  'connection.create',
  'connection.update',
  'connection.delete',
  'connection.test',
  'environment.create',
  'environment.update',
  'environment.delete',
  'workflow.create',
  'workflow.update',
  'workflow.delete',
  'workflow.run',
  'workflow_run.approve',
  'workflow_run.reject',
  'workflow_run.cancel',
  'workflow_run.approval_timeout',
  'auth.sign_in',
  'auth.change_password',
  'auth.setup',
  'auth_settings.update',
  'auth_settings.rotate_session_secret',
  'user.create',
  'user.update',
  'user.delete',
  'user.reset_password',
  'api_key.create',
  'api_key.revoke',
  'calendar_token.issue',
  'audit_log.view',
  'audit_log.suppressed',
  'stored_secrets.reseal',
]);
export type AuditAction = z.output<typeof AuditAction>;

export const AuditActorKind = z.enum(['user', 'oidc', 'api_key', 'anonymous', 'system', 'cli']);
export type AuditActorKind = z.output<typeof AuditActorKind>;

export const AuditActor = z.object({
  kind: AuditActorKind,
  id: z.string().nullable().describe('User id, API key id or OIDC subject; null when unknown.'),
  name: z.string(),
});
export type AuditActor = z.output<typeof AuditActor>;

export const AuditResource = z.object({
  type: AuditResourceType,
  id: z.string().nullable().describe('Id, or the key for connections and environments.'),
  name: z.string().nullable().describe('Name when the entry was written.'),
});
export type AuditResource = z.output<typeof AuditResource>;

const rejection = {
  code: z.string(),
  message: z.string(),
  paths: z.array(z.string()).describe('Fields the error points at, without their values.'),
};

export const AuditOutcome = z.discriminatedUnion('status', [
  z.object({ status: z.literal('succeeded') }),
  z.object({ status: z.literal('denied'), ...rejection }),
  z.object({ status: z.literal('failed'), ...rejection }),
]);
export type AuditOutcome = z.output<typeof AuditOutcome>;

export const AuditOutcomeStatus = z.enum(['succeeded', 'denied', 'failed']);
export type AuditOutcomeStatus = z.output<typeof AuditOutcomeStatus>;

export const AuditChange = z.object({
  path: z.string(),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
});
export type AuditChange = z.output<typeof AuditChange>;

export const AuditOrigin = z.object({
  source: z.enum(['api', 'mcp', 'engine', 'cli']),
  requestId: z.string().nullable().describe('Shared by every entry one request wrote.'),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
});
export type AuditOrigin = z.output<typeof AuditOrigin>;

export const AuditEntry = z.object({
  id: AuditEntryId,
  at: z.date(),
  actor: AuditActor,
  action: z.string().describe('What was done, such as job.update.'),
  resource: AuditResource,
  outcome: AuditOutcome,
  changes: z.array(AuditChange).describe('Fields that changed; secrets read ***.'),
  changesTruncated: z.boolean().describe('More fields changed, or a value was too long to keep.'),
  details: z.record(z.string(), z.unknown()),
  origin: AuditOrigin,
});
export type AuditEntry = z.output<typeof AuditEntry>;

export type AuditDraft = Omit<AuditEntry, 'id' | 'at' | 'action'> & {
  readonly action: AuditAction;
};

export const SYSTEM_ACTOR: AuditActor = { kind: 'system', id: null, name: 'Cloud Trigger' };

export const ENGINE_ORIGIN: AuditOrigin = {
  source: 'engine',
  requestId: null,
  ip: null,
  userAgent: null,
};
