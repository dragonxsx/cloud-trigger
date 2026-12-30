import { createHmac, randomBytes } from 'node:crypto';

import {
  type ApiKey,
  type AuditDiff,
  type AuthMethods,
  type Connection,
  ConnectionSpec,
  type Environment,
  EnvironmentSpec,
  type Group,
  GroupSpec,
  type Job,
  JobSpec,
  type ProviderRegistry,
  SecretFields,
  type User,
  type Workflow,
  WorkflowSpec,
  auditChanges,
  isRecord,
  redactSecret,
  stableJson,
} from '@cloud-trigger/core';

const FINGERPRINT_PREFIX = `secret:${randomBytes(16).toString('base64url')}:`;
const FINGERPRINT_KEY = randomBytes(32);

const fingerprint = (secret: unknown): unknown =>
  secret === undefined || secret === null
    ? secret
    : FINGERPRINT_PREFIX +
      createHmac('sha256', FINGERPRINT_KEY).update(stableJson(secret)).digest('base64url');

const isFingerprint = (value: unknown): boolean =>
  typeof value === 'string' && value.startsWith(FINGERPRINT_PREFIX);

const pick = (entity: object, keys: readonly string[]): Record<string, unknown> =>
  Object.fromEntries(Object.entries(entity).filter(([key]) => keys.includes(key)));

const specView = (schema: { readonly shape: object }, ...extra: readonly string[]) => {
  const keys = [...Object.keys(schema.shape), ...extra];

  return (entity: object) => pick(entity, keys);
};

const jobView = specView(JobSpec, 'pausedReason');
const groupView = specView(GroupSpec);
const workflowView = specView(WorkflowSpec);
const connectionView = specView(ConnectionSpec);
const environmentView = specView(EnvironmentSpec);
const userView = (user: User) => pick(user, ['username', 'scopes', 'disabled']);
const apiKeyView = (key: ApiKey) => pick(key, ['name', 'prefix', 'scopes']);
const methodsView = (methods: AuthMethods) => pick(methods, ['local', 'oidc', 'anonymous']);

type Compare<T> = (before: T | undefined, after: T | undefined) => AuditDiff;

const comparing =
  <T>(view: (entity: T) => unknown): Compare<T> =>
  (before, after) =>
    auditChanges(before && view(before), after && view(after), isFingerprint);

export const compareUsers: Compare<User> = comparing(userView);
export const compareAuthMethods: Compare<AuthMethods> = comparing(methodsView);

export class AuditSnapshots {
  readonly #fields: SecretFields;

  readonly job: Compare<Job>;
  readonly group: Compare<Group>;
  readonly workflow: Compare<Workflow>;
  readonly connection: Compare<Connection>;
  readonly environment: Compare<Environment> = comparing(environmentView);
  readonly user = compareUsers;
  readonly apiKey: Compare<ApiKey> = comparing(apiKeyView);
  readonly authMethods = compareAuthMethods;

  constructor(registry: ProviderRegistry) {
    const fields = new SecretFields(registry, { undescribedIsSecret: true });
    this.#fields = fields;
    this.job = comparing((job) => jobView(fields.job(job, fingerprint)));
    this.group = comparing((group) => groupView(fields.group(group, fingerprint)));
    this.workflow = comparing((workflow) => workflowView(fields.workflow(workflow, fingerprint)));
    this.connection = comparing((connection) =>
      connectionView(fields.connection(connection, fingerprint)),
    );
  }

  redactedConnectionConfig(type: string, config: unknown): unknown {
    const draft = ConnectionSpec.parse({ key: 'draft', type, config });

    const redacted = this.#fields.connection(draft, redactSecret).config;
    const described = this.#fields.schema('connection', type)?.properties;

    return isRecord(redacted) && described ? pick(redacted, Object.keys(described)) : redacted;
  }
}
