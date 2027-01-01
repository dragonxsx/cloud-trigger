import {
  type AuditEntry,
  newAuditEntryId,
  type ApiKey,
  AuthMethods,
  type AuthMethodsInput,
  type AuthSettings,
  type Scope,
  type User,
  newApiKeyId,
  newUserId,
  type Workflow,
  type WorkflowRun,
  WorkflowSpec,
  WorkflowStarts,
  type WorkflowSpecInput,
  newWorkflowId,
  newWorkflowRunId,
  nodeJobIds,
  startWorkflowRun,
  type FinishedRun,
  type Job,
  type Run,
  type NotificationDelivery,
  JobSpec,
  type JobSpecInput,
  type PendingRun,
  createJob,
  newDeliveries,
  newJobId,
  newPendingRun,
  newRunId,
} from '@cloud-trigger/core';

export const T0 = new Date('2026-01-01T00:00:00.000Z');
export const at = (ms: number): Date => new Date(T0.getTime() + ms);

export const makeJob = (spec: Partial<JobSpecInput> = {}, nextFireAt: Date | null = T0): Job =>
  createJob({
    id: newJobId(),
    spec: JobSpec.parse({
      name: 'job',
      trigger: { type: 'interval', config: { every: 1, unit: 'minutes' } },
      target: { type: 'http', config: { url: 'http://localhost' } },
      ...spec,
    }),
    nextFireAt,
    now: T0,
  });

export const makePendingRun = (
  job: Job,
  p: { scheduledAt?: Date; key?: string } = {},
): PendingRun =>
  newPendingRun({
    id: newRunId(),
    job,
    reason: 'scheduled',
    scheduledAt: p.scheduledAt ?? T0,
    sla: job.policy.sla ?? {},
    ...(p.key !== undefined && { idempotencyKey: p.key }),
    now: T0,
  });

export const makeFinishedRun = (
  job: Job,
  p: {
    readonly finishedAt: Date;
    readonly scheduledAt?: Date;
    readonly status?: 'succeeded' | 'failed' | 'timed_out';
    readonly code?: string;
    readonly statusCode?: number;
  },
): FinishedRun => {
  const { availableAt: _availableAt, ...base } = makePendingRun(job, {
    scheduledAt: p.scheduledAt ?? T0,
  });
  const status = p.status ?? 'failed';

  return {
    ...base,
    status,
    finishedAt: p.finishedAt,
    updatedAt: p.finishedAt,
    result: {
      outcome: status === 'succeeded' ? 'success' : 'failure',
      durationMs: 1,
      ...(p.statusCode !== undefined && { statusCode: p.statusCode }),
      ...(p.code !== undefined && {
        error: { code: p.code, message: `${p.code} happened`, retryable: false },
      }),
    },
  };
};

export const makeFailureKeySamples = (finishedAt: Date = T0): readonly Run[] => {
  const job = makeJob();
  const samples: readonly Omit<Parameters<typeof makeFinishedRun>[1], 'finishedAt'>[] = [
    { code: 'http_assertion', statusCode: 500 },
    { code: "it's:odd", statusCode: 0 },
    { code: 'network_error' },
    { code: '', statusCode: 502 },
    { statusCode: 503 },
    {},
    { status: 'timed_out', code: 'timeout' },
    {
      code: `${'\u{1F4A5}'.repeat(150)}${'é'.repeat(49)}\u{1F4A5}${'x'.repeat(4_000)}`,
      statusCode: 500,
    },
    { status: 'succeeded', statusCode: 200 },
  ];

  return [
    ...samples.map((sample) => makeFinishedRun(job, { finishedAt, ...sample })),
    { ...makeFinishedRun(job, { finishedAt }), result: null },
    makePendingRun(job),
  ];
};

export const makeDelivery = (
  job: Job,
  p: { subject?: string; now?: Date } = {},
): NotificationDelivery => {
  const [delivery] = newDeliveries({
    rules: [
      { on: ['success'], notifier: { type: 'webhook', config: { url: 'http://localhost' } } },
    ],
    environment: null,
    event: {
      event: 'success',
      jobId: job.id,
      jobName: job.name,
      runId: null,
      status: 'succeeded',
      attempt: 1,
      scheduledAt: T0,
      lateReasons: [],
      result: null,
      occurredAt: T0,
    },
    subject: p.subject ?? newRunId(),
    now: p.now ?? T0,
  });
  if (!delivery) {
    throw new Error('expected a delivery');
  }

  return delivery;
};

export const makeWorkflow = (
  spec: Partial<WorkflowSpecInput> = {},
  nextFireAt: Date | null = null,
): Workflow => ({
  ...WorkflowSpec.parse({
    name: 'workflow',
    nodes: [
      { key: 'first', kind: 'job', jobId: newJobId() },
      { key: 'gate', kind: 'approval', timeoutMs: 1_000 },
    ],
    edges: [{ from: 'first', to: 'gate' }],
    ...spec,
  }),
  id: newWorkflowId(),
  ...WorkflowStarts.parse({}),
  inlineJobIds: {},
  expandedFrom: null,
  expandedFromName: null,
  nextFireAt,
  lastFiredAt: null,
  fireCount: 0,
  version: 1,
  createdAt: T0,
  updatedAt: T0,
});

export const makeWorkflowRun = (
  workflow: Workflow,
  p: { key?: string; now?: Date } = {},
): WorkflowRun =>
  startWorkflowRun(workflow, {
    id: newWorkflowRunId(),
    jobIds: nodeJobIds(workflow),
    reason: 'manual',
    idempotencyKey: p.key ?? null,
    now: p.now ?? T0,
  }).run;

export const makeAuthSettings = (methods: AuthMethodsInput = {}): AuthSettings => ({
  ...AuthMethods.parse(methods),
  version: 1,
  sessionSecret: 'x'.repeat(48),
  completedAt: T0,
  updatedAt: T0,
});

export const makeUser = (
  p: { username?: string; scopes?: Scope[]; disabled?: boolean } = {},
): User => ({
  id: newUserId(),
  username: p.username ?? 'admin',
  passwordHash: '$argon2id$fake',
  scopes: p.scopes ?? ['admin'],
  disabled: p.disabled ?? false,
  tokenVersion: 0,
  version: 1,
  createdAt: T0,
  updatedAt: T0,
});

export const makeApiKey = (p: { name?: string; hash?: string; scopes?: Scope[] } = {}): ApiKey => ({
  id: newApiKeyId(),
  name: p.name ?? 'ci',
  hash: p.hash ?? 'a'.repeat(64),
  prefix: 'ct_abcde',
  scopes: p.scopes ?? ['write'],
  createdAt: T0,
});

let auditSeq = 0;

export const makeAuditEntry = (p: Partial<Omit<AuditEntry, 'id'>> = {}): AuditEntry => {
  const when = p.at ?? T0;

  return {
    id: newAuditEntryId(when, auditSeq++),
    actor: { kind: 'user', id: 'user-0', name: 'admin' },
    action: 'job.update',
    resource: { type: 'job', id: 'job-0', name: 'nightly' },
    outcome: { status: 'succeeded' },
    changes: [],
    changesTruncated: false,
    details: {},
    origin: { source: 'api', requestId: 'req-0', ip: '192.0.2.1', userAgent: 'test' },
    ...p,
    at: when,
  };
};
