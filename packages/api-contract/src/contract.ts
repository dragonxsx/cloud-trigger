import {
  type AuditAction,
  type AuditResourceType,
  Connection,
  ConnectionSpec,
  Environment,
  EnvironmentSpec,
  Group,
  GroupSpec,
  Job,
  JobSpec,
  NotificationDelivery,
  PendingRun,
  Run,
  Workflow,
  WorkflowRun,
  WorkflowSpec,
} from '@cloud-trigger/core';
import { eventIterator, oc } from '@orpc/contract';
import { z } from 'zod';

import {
  AcknowledgeResult,
  AnalyticsRange,
  AuditLogQuery,
  AuditPage,
  ApiKeyIdParam,
  ApiKeyView,
  AuthConfig,
  AuthSettingsView,
  ChangePasswordInput,
  CreateApiKeyInput,
  CreateUserInput,
  CreateWorkflowFromJobInput,
  CreatedApiKey,
  DatabaseTestInput,
  DatabaseTestResult,
  LoginInput,
  OidcTestInput,
  OidcTestResult,
  ResetPasswordInput,
  SessionToken,
  SetupCompleteInput,
  SetupStatus,
  SetupTokenInput,
  UpdateAuthSettingsInput,
  UpdateUserInput,
  UserIdParam,
  UserListQuery,
  UserPage,
  UserView,
  AnalyticsSummary,
  BackfillInput,
  BackfillResult,
  ExtractConnectionInput,
  ExtractConnectionResult,
  ConfigIssue,
  ConnectionKeyParam,
  ConnectionListQuery,
  EnvironmentKeyParam,
  EnvironmentListQuery,
  EnvironmentPage,
  UpdateEnvironmentInput,
  ConnectionPage,
  ConnectionTestInput,
  ConnectionTestOutcome,
  ConnectionUsages,
  OpenApiAnalysis,
  OpenApiPreviewInput,
  UpdateConnectionInput,
  ExplainQuery,
  ExportQuery,
  ImportInput,
  ImportResult,
  Explanation,
  GroupIdParam,
  GroupListQuery,
  GroupPage,
  IdParam,
  JobDependencies,
  JobListQuery,
  JobPage,
  Me,
  ProviderInfo,
  ProviderKind,
  BulkReplayResult,
  RunFailurePage,
  RunFailuresQuery,
  RunIdParam,
  RunSelectionInput,
  RunListQuery,
  RunPage,
  SchedulePreview,
  type Scope,
  TimeseriesPoint,
  TimeseriesQuery,
  TopError,
  TopErrorsQuery,
  UpdateGroupInput,
  UpdateJobInput,
  ApprovalInput,
  UpdateWorkflowInput,
  WorkflowIdParam,
  WorkflowListQuery,
  WorkflowPage,
  WorkflowRunIdParam,
  WorkflowRunListQuery,
  WorkflowRunPage,
} from './schemas.js';

export interface McpToolMeta {
  readonly name: string;
  readonly description?: string;
  readonly destructive?: boolean;
}

export interface AuditMeta {
  readonly action: AuditAction;
  readonly resourceType: AuditResourceType;
}

export interface ApiMeta {
  readonly minimumScope: Scope;
  readonly public?: boolean;
  readonly audit?: AuditMeta;
  readonly mcp?: McpToolMeta;
}

const readTool = (mcp: McpToolMeta): ApiMeta => ({ minimumScope: 'read', mcp });
const writeTool = (mcp: McpToolMeta): ApiMeta => ({ minimumScope: 'write', mcp });

const base = oc.$meta<ApiMeta>({ minimumScope: 'read' }).errors({
  UNAUTHORIZED: { status: 401 },
  FORBIDDEN: { status: 403 },
  NOT_FOUND: { status: 404 },
  CONFLICT: { status: 409 },
  INVALID_CONFIG: { status: 422, data: z.object({ issues: z.array(ConfigIssue) }) },
  SETUP_REQUIRED: { status: 503 },
  TOO_MANY_REQUESTS: { status: 429 },
});
const write = base.meta({ minimumScope: 'write' });
const admin = base.meta({ minimumScope: 'admin' });
const open = base.meta({ minimumScope: 'read', public: true });

const auditedAs =
  (meta: ApiMeta) =>
  (action: AuditAction, resourceType: AuditResourceType): ApiMeta => ({
    ...meta,
    audit: { action, resourceType },
  });
const auditedRead = auditedAs({ minimumScope: 'read' });
const auditedWrite = auditedAs({ minimumScope: 'write' });
const auditedAdmin = auditedAs({ minimumScope: 'admin' });
const auditedOpen = auditedAs({ minimumScope: 'read', public: true });

const jobs = {
  list: base
    .route({ method: 'GET', path: '/jobs', summary: 'List jobs' })
    .meta(
      readTool({
        name: 'list_jobs',
        description:
          'List jobs, newest first unless sort is set (name, nextRun, lastSuccess or failures, with order). Filter by search text, tag, group, state (active, paused, disabled) or failing.',
      }),
    )
    .input(JobListQuery)
    .output(JobPage),
  export: admin
    .route({
      method: 'GET',
      path: '/jobs/export',
      summary: 'Export jobs as YAML (secrets redacted), keyed by name',
    })
    .meta(auditedAdmin('job.export', 'job'))
    .input(ExportQuery)
    .output(z.file().mime(['application/yaml'])),
  import: admin
    .route({
      method: 'POST',
      path: '/jobs/import',
      summary: 'Import jobs from YAML; nothing is written if any document has issues',
    })
    .meta(auditedAdmin('job.import', 'job'))
    .input(ImportInput)
    .output(ImportResult),
  tags: base
    .route({ method: 'GET', path: '/jobs/tags', summary: 'List the tags in use, in order' })
    .output(z.array(z.string())),
  get: base
    .route({ method: 'GET', path: '/jobs/{id}' })
    .meta(readTool({ name: 'get_job', description: 'Get one job, with secrets redacted.' }))
    .input(IdParam)
    .output(Job),
  create: write
    .route({ method: 'POST', path: '/jobs', successStatus: 201 })
    .meta(
      writeTool({
        name: 'create_job',
        description:
          'Create a job. Provider configs follow the JSON Schemas from GET /api/providers; reference secrets as {{secret:NAME}}. To call a saved API, set target.connection to { key, endpoint } from list_connections; target.config then only overrides the endpoint fields.',
      }),
    )
    .meta(auditedWrite('job.create', 'job'))
    .input(JobSpec)
    .output(Job),
  update: write
    .route({ method: 'PUT', path: '/jobs/{id}' })
    .meta(auditedWrite('job.update', 'job'))
    .input(UpdateJobInput)
    .output(Job),
  delete: write
    .route({ method: 'DELETE', path: '/jobs/{id}' })
    .meta(auditedWrite('job.delete', 'job'))
    .input(IdParam)
    .output(z.object({ deleted: z.boolean() })),
  validate: base
    .route({
      method: 'POST',
      path: '/jobs/validate',
      summary: 'Validate a job spec and preview its schedule',
    })
    .input(JobSpec)
    .output(SchedulePreview),
  pause: write
    .route({ method: 'POST', path: '/jobs/{id}/pause' })
    .meta(writeTool({ name: 'pause_job', description: 'Pause a job so it stops scheduling runs.' }))
    .meta(auditedWrite('job.pause', 'job'))
    .input(IdParam.extend({ reason: z.string().max(500).optional() }))
    .output(Job),
  resume: write
    .route({ method: 'POST', path: '/jobs/{id}/resume' })
    .meta(writeTool({ name: 'resume_job', description: 'Resume a paused job.' }))
    .meta(auditedWrite('job.resume', 'job'))
    .input(IdParam)
    .output(Job),
  backfill: write
    .route({
      method: 'POST',
      path: '/jobs/{id}/backfill',
      summary: 'Enqueue runs for past fire times (idempotent per fire time)',
    })
    .meta(auditedWrite('job.backfill', 'job'))
    .input(BackfillInput)
    .output(BackfillResult),
  extractConnection: write
    .route({
      method: 'POST',
      path: '/jobs/{id}/extract-connection',
      summary: 'Move an inline target, trigger or notifier config onto a new connection',
    })
    .meta(auditedWrite('job.extract_connection', 'job'))
    .input(ExtractConnectionInput)
    .output(ExtractConnectionResult),
  explain: base
    .route({
      method: 'GET',
      path: '/jobs/{id}/explain',
      summary: "Why didn't it run? Recent scheduler decisions plus a narrative",
    })
    .meta(
      readTool({
        name: 'explain_job',
        description: 'Explain why a job did or did not run recently, and when it runs next.',
      }),
    )
    .input(ExplainQuery)
    .output(Explanation),
  dependencies: base
    .route({
      method: 'GET',
      path: '/jobs/{id}/dependencies',
      summary: 'Jobs this job runs after, and jobs that run after it',
    })
    .input(IdParam)
    .output(JobDependencies),
  run: write
    .route({
      method: 'POST',
      path: '/jobs/{id}/run',
      summary: 'Trigger a run now',
      successStatus: 202,
    })
    .meta(
      writeTool({
        name: 'run_job',
        description: 'Queue a run of a job now. Pass idempotencyKey to make retries safe.',
      }),
    )
    .meta(auditedWrite('job.run', 'job'))
    .input(IdParam.extend({ idempotencyKey: z.string().max(200).optional() }))
    .output(PendingRun),
};

const runs = {
  list: base
    .route({ method: 'GET', path: '/runs' })
    .meta(
      readTool({
        name: 'list_runs',
        description:
          'List runs, newest first. Filter by job, status, reason, failureKey, errorCode, scheduled time (from, to) or finish time (finishedFrom, finishedTo).',
      }),
    )
    .input(RunListQuery)
    .output(RunPage),
  failures: base
    .route({
      method: 'GET',
      path: '/runs/failures',
      summary: 'Undismissed failures grouped by job and error, newest first',
    })
    .input(RunFailuresQuery)
    .output(RunFailurePage),
  get: base
    .route({ method: 'GET', path: '/runs/{id}' })
    .meta(readTool({ name: 'get_run', description: 'Get one run with its attempts and results.' }))
    .input(RunIdParam)
    .output(Run),
  cancel: write
    .route({ method: 'POST', path: '/runs/{id}/cancel' })
    .meta(auditedWrite('run.cancel', 'run'))
    .input(RunIdParam)
    .output(Run),
  replay: write
    .route({ method: 'POST', path: '/runs/{id}/replay', successStatus: 202 })
    .meta(auditedWrite('run.replay', 'run'))
    .input(RunIdParam)
    .output(PendingRun),
  replayMany: write
    .route({
      method: 'POST',
      path: '/runs/replay',
      summary: 'Replay finished runs by id, or whole groups of failures',
      successStatus: 202,
    })
    .meta(auditedWrite('run.replay', 'run'))
    .input(RunSelectionInput)
    .output(BulkReplayResult),
  acknowledge: write
    .route({
      method: 'POST',
      path: '/runs/acknowledge',
      summary: 'Dismiss failed runs, by id or by group, from the failed-runs inbox',
    })
    .meta(auditedWrite('run.acknowledge', 'run'))
    .input(RunSelectionInput)
    .output(AcknowledgeResult),
  notifications: base
    .route({
      method: 'GET',
      path: '/runs/{id}/notifications',
      summary: 'Notification deliveries for a run',
    })
    .input(RunIdParam)
    .output(z.array(NotificationDelivery)),
  stream: base
    .route({ method: 'GET', path: '/stream/runs', summary: 'Server-sent events of run changes' })
    .input(z.object({ jobId: IdParam.shape.id.optional() }))
    .output(eventIterator(Run)),
};

const groups = {
  list: base
    .route({ method: 'GET', path: '/groups', summary: 'List groups' })
    .input(GroupListQuery)
    .output(GroupPage),
  get: base.route({ method: 'GET', path: '/groups/{id}' }).input(GroupIdParam).output(Group),
  create: write
    .route({ method: 'POST', path: '/groups', successStatus: 201 })
    .meta(auditedWrite('group.create', 'group'))
    .input(GroupSpec)
    .output(Group),
  update: write
    .route({ method: 'PUT', path: '/groups/{id}' })
    .meta(auditedWrite('group.update', 'group'))
    .input(UpdateGroupInput)
    .output(Group),
  delete: write
    .route({
      method: 'DELETE',
      path: '/groups/{id}',
      summary: 'Delete a group; CONFLICT while it still has jobs',
    })
    .meta(auditedWrite('group.delete', 'group'))
    .input(GroupIdParam)
    .output(z.object({ deleted: z.boolean() })),
};

const connections = {
  test: write
    .route({
      method: 'POST',
      path: '/connections/test',
      summary: 'Check that a connection is reachable and its credentials work',
    })
    .meta(auditedWrite('connection.test', 'connection'))
    .input(ConnectionTestInput)
    .output(ConnectionTestOutcome),
  openapiPreview: write
    .route({
      method: 'POST',
      path: '/connections/openapi/preview',
      summary:
        'Read an OpenAPI document into endpoint drafts for an http connection; saves nothing',
    })
    .input(OpenApiPreviewInput)
    .output(OpenApiAnalysis),
  list: base
    .route({ method: 'GET', path: '/connections', summary: 'List connections by key' })
    .meta(
      readTool({
        name: 'list_connections',
        description:
          'List saved connections (base URL, credentials and named endpoints) that job targets can reference by key.',
      }),
    )
    .input(ConnectionListQuery)
    .output(ConnectionPage),
  create: write
    .route({ method: 'POST', path: '/connections', successStatus: 201 })
    .meta(auditedWrite('connection.create', 'connection'))
    .input(ConnectionSpec)
    .output(Connection),
  get: base
    .route({ method: 'GET', path: '/connections/{key}' })
    .input(ConnectionKeyParam)
    .output(Connection),
  usages: base
    .route({
      method: 'GET',
      path: '/connections/{key}/usages',
      summary: 'Jobs and groups that use a connection',
    })
    .input(ConnectionKeyParam)
    .output(ConnectionUsages),
  update: write
    .route({
      method: 'PUT',
      path: '/connections/{key}',
      summary: 'Update a connection; INVALID_CONFIG when a job using it would break',
    })
    .meta(auditedWrite('connection.update', 'connection'))
    .input(UpdateConnectionInput)
    .output(Connection),
  delete: write
    .route({
      method: 'DELETE',
      path: '/connections/{key}',
      summary: 'Delete a connection; CONFLICT while jobs use it',
    })
    .meta(auditedWrite('connection.delete', 'connection'))
    .input(ConnectionKeyParam)
    .output(z.object({ deleted: z.boolean() })),
};

const environments = {
  list: base
    .route({ method: 'GET', path: '/environments', summary: 'List environments by key' })
    .input(EnvironmentListQuery)
    .output(EnvironmentPage),
  create: write
    .route({ method: 'POST', path: '/environments', successStatus: 201 })
    .meta(auditedWrite('environment.create', 'environment'))
    .input(EnvironmentSpec)
    .output(Environment),
  get: base
    .route({ method: 'GET', path: '/environments/{key}' })
    .input(EnvironmentKeyParam)
    .output(Environment),
  update: write
    .route({ method: 'PUT', path: '/environments/{key}' })
    .meta(auditedWrite('environment.update', 'environment'))
    .input(UpdateEnvironmentInput)
    .output(Environment),
  delete: write
    .route({
      method: 'DELETE',
      path: '/environments/{key}',
      summary:
        'Delete an environment; CONFLICT while a job, group, workflow or connection overlay uses it',
    })
    .meta(auditedWrite('environment.delete', 'environment'))
    .input(EnvironmentKeyParam)
    .output(z.object({ deleted: z.boolean() })),
};

const calendar = {
  token: base
    .route({
      method: 'POST',
      path: '/calendar/token',
      summary: 'Issue a token for subscribing to /calendar.ics from a calendar app',
    })
    .meta(auditedRead('calendar_token.issue', 'calendar_token'))
    .input(z.object({}))
    .output(z.object({ token: z.string(), url: z.string() })),
};

const analytics = {
  summary: base
    .route({ method: 'GET', path: '/analytics/summary' })
    .meta(
      readTool({
        name: 'analytics_summary',
        description: 'Run totals, success rate and p50/p95 latency for a time range.',
      }),
    )
    .input(AnalyticsRange)
    .output(AnalyticsSummary),
  timeseries: base
    .route({ method: 'GET', path: '/analytics/timeseries' })
    .input(TimeseriesQuery)
    .output(z.array(TimeseriesPoint)),
  topErrors: base
    .route({ method: 'GET', path: '/analytics/top-errors' })
    .input(TopErrorsQuery)
    .output(z.array(TopError)),
};

const providers = {
  list: base
    .route({ method: 'GET', path: '/providers' })
    .input(z.object({ kind: ProviderKind.optional() }))
    .output(z.array(ProviderInfo)),
};

const workflows = {
  list: base
    .route({ method: 'GET', path: '/workflows', summary: 'List workflows' })
    .meta(readTool({ name: 'list_workflows', description: 'List DAG workflows.' }))
    .input(WorkflowListQuery)
    .output(WorkflowPage),
  get: base
    .route({ method: 'GET', path: '/workflows/{id}' })
    .input(WorkflowIdParam)
    .output(Workflow),
  create: write
    .route({ method: 'POST', path: '/workflows', successStatus: 201 })
    .meta(auditedWrite('workflow.create', 'workflow'))
    .input(WorkflowSpec)
    .output(Workflow),
  createFromJob: write
    .route({
      method: 'POST',
      path: '/workflows/from-job',
      successStatus: 201,
      summary: 'Expand a job into a workflow; the job becomes its first step',
      description:
        'The job keeps its ID, run history and badge, and its schedule moves to the workflow. CONFLICT when the job changed, already belongs to a workflow or starts from an event.',
    })
    .meta(auditedWrite('workflow.create', 'workflow'))
    .input(CreateWorkflowFromJobInput)
    .output(Workflow),
  update: write
    .route({ method: 'PUT', path: '/workflows/{id}' })
    .meta(auditedWrite('workflow.update', 'workflow'))
    .input(UpdateWorkflowInput)
    .output(Workflow),
  delete: write
    .route({ method: 'DELETE', path: '/workflows/{id}' })
    .meta(auditedWrite('workflow.delete', 'workflow'))
    .input(WorkflowIdParam)
    .output(z.object({ deleted: z.boolean() })),
  run: write
    .route({
      method: 'POST',
      path: '/workflows/{id}/run',
      successStatus: 202,
      summary: 'Start a workflow run now',
    })
    .meta(auditedWrite('workflow.run', 'workflow'))
    .input(WorkflowIdParam)
    .output(WorkflowRun),
};

const workflowRuns = {
  list: base
    .route({
      method: 'GET',
      path: '/workflow-runs',
      summary: 'List workflow runs; event bodies are left empty, get one run to read its event',
    })
    .input(WorkflowRunListQuery)
    .output(WorkflowRunPage),
  get: base
    .route({ method: 'GET', path: '/workflow-runs/{id}' })
    .input(WorkflowRunIdParam)
    .output(WorkflowRun),
  approve: write
    .route({
      method: 'POST',
      path: '/workflow-runs/{id}/approve',
      summary: 'Approve a waiting approval gate',
    })
    .meta(
      writeTool({
        name: 'approve_workflow_run',
        description: 'Approve a workflow approval gate that is waiting for a decision.',
      }),
    )
    .meta(auditedWrite('workflow_run.approve', 'workflow_run'))
    .input(ApprovalInput)
    .output(WorkflowRun),
  reject: write
    .route({
      method: 'POST',
      path: '/workflow-runs/{id}/reject',
      summary: 'Reject a waiting approval gate',
    })
    .meta(auditedWrite('workflow_run.reject', 'workflow_run'))
    .input(ApprovalInput)
    .output(WorkflowRun),
  cancel: write
    .route({ method: 'POST', path: '/workflow-runs/{id}/cancel' })
    .meta(auditedWrite('workflow_run.cancel', 'workflow_run'))
    .input(WorkflowRunIdParam)
    .output(WorkflowRun),
};

const auth = {
  me: base.route({ method: 'GET', path: '/me' }).input(z.object({})).output(Me),
  config: open
    .route({
      method: 'GET',
      path: '/auth/config',
      summary: 'How the UI can sign in (no authentication required)',
    })
    .input(z.object({}))
    .output(AuthConfig),
  login: open
    .route({ method: 'POST', path: '/auth/login', summary: 'Sign in with a username and password' })
    .meta(auditedOpen('auth.sign_in', 'user'))
    .input(LoginInput)
    .output(SessionToken),
  changePassword: base
    .route({
      method: 'POST',
      path: '/auth/password',
      summary: 'Change your own password; signs out your other sessions',
    })
    .meta(auditedRead('auth.change_password', 'user'))
    .input(ChangePasswordInput)
    .output(SessionToken),
};

const setup = {
  status: open
    .route({ method: 'GET', path: '/setup/status', summary: 'Which first-run setup step is due' })
    .input(z.object({}))
    .output(SetupStatus),
  verifyToken: open
    .route({ method: 'POST', path: '/setup/verify', summary: 'Check the one-time setup token' })
    .input(SetupTokenInput)
    .output(z.object({ ok: z.literal(true) })),
  testDatabase: open
    .route({
      method: 'POST',
      path: '/setup/database/test',
      summary: 'Try a database connection and return the env vars that select it',
    })
    .input(DatabaseTestInput)
    .output(DatabaseTestResult),
  testOidc: open
    .route({
      method: 'POST',
      path: '/setup/oidc/test',
      summary: 'Fetch OpenID discovery for an issuer (setup token, or the admin scope)',
    })
    .input(OidcTestInput)
    .output(OidcTestResult),
  complete: open
    .route({
      method: 'POST',
      path: '/setup/complete',
      summary: 'Save the sign-in methods and create the first admin account',
    })
    .meta(auditedOpen('auth.setup', 'user'))
    .input(SetupCompleteInput)
    .output(SessionToken),
};

const authSettings = {
  get: admin
    .route({ method: 'GET', path: '/auth-settings' })
    .input(z.object({}))
    .output(AuthSettingsView),
  update: admin
    .route({ method: 'PUT', path: '/auth-settings' })
    .meta(auditedAdmin('auth_settings.update', 'auth_settings'))
    .input(UpdateAuthSettingsInput)
    .output(AuthSettingsView),
  rotateSessionSecret: admin
    .route({
      method: 'POST',
      path: '/auth-settings/rotate-session-secret',
      summary: 'Sign out every password session, including yours',
    })
    .meta(auditedAdmin('auth_settings.rotate_session_secret', 'auth_settings'))
    .input(z.object({}))
    .output(AuthSettingsView),
};

const users = {
  list: admin.route({ method: 'GET', path: '/users' }).input(UserListQuery).output(UserPage),
  create: admin
    .route({ method: 'POST', path: '/users', successStatus: 201 })
    .meta(auditedAdmin('user.create', 'user'))
    .input(CreateUserInput)
    .output(UserView),
  get: admin.route({ method: 'GET', path: '/users/{id}' }).input(UserIdParam).output(UserView),
  update: admin
    .route({ method: 'PUT', path: '/users/{id}' })
    .meta(auditedAdmin('user.update', 'user'))
    .input(UpdateUserInput)
    .output(UserView),
  delete: admin
    .route({ method: 'DELETE', path: '/users/{id}' })
    .meta(auditedAdmin('user.delete', 'user'))
    .input(UserIdParam)
    .output(z.object({ deleted: z.boolean() })),
  resetPassword: admin
    .route({
      method: 'POST',
      path: '/users/{id}/password',
      summary: "Set a user's password and sign out their sessions",
    })
    .meta(auditedAdmin('user.reset_password', 'user'))
    .input(ResetPasswordInput)
    .output(UserView),
};

const apiKeys = {
  list: admin
    .route({ method: 'GET', path: '/api-keys' })
    .input(z.object({}))
    .output(z.array(ApiKeyView)),
  create: admin
    .route({ method: 'POST', path: '/api-keys', successStatus: 201 })
    .meta(auditedAdmin('api_key.create', 'api_key'))
    .input(CreateApiKeyInput)
    .output(CreatedApiKey),
  revoke: admin
    .route({ method: 'DELETE', path: '/api-keys/{id}' })
    .meta(auditedAdmin('api_key.revoke', 'api_key'))
    .input(ApiKeyIdParam)
    .output(z.object({ revoked: z.boolean() })),
};

const auditLog = {
  list: admin
    .route({
      method: 'GET',
      path: '/audit-log',
      summary: 'Who changed what, newest first',
      description:
        'Entries are append-only. Secrets read ***, and from and to are inclusive. Listing is recorded once per caller every 10 minutes on each API replica.',
    })
    .meta(auditedAdmin('audit_log.view', 'audit_log'))
    .input(AuditLogQuery)
    .output(AuditPage),
};

export const contract = oc.prefix('/api').router({
  jobs: oc.tag('Jobs').router(jobs),
  runs: oc.tag('Runs').router(runs),
  groups: oc.tag('Groups').router(groups),
  connections: oc.tag('Connections').router(connections),
  environments: oc.tag('Environments').router(environments),
  workflows: oc.tag('Workflows').router(workflows),
  workflowRuns: oc.tag('Workflows').router(workflowRuns),
  calendar: oc.tag('Calendar').router(calendar),
  analytics: oc.tag('Analytics').router(analytics),
  providers: oc.tag('Providers').router(providers),
  auth: oc.tag('Auth').router(auth),
  setup: oc.tag('Setup').router(setup),
  authSettings: oc.tag('Access').router(authSettings),
  users: oc.tag('Access').router(users),
  apiKeys: oc.tag('Access').router(apiKeys),
  auditLog: oc.tag('Audit log').router(auditLog),
});

export type Contract = typeof contract;
