import { isDeepStrictEqual } from 'node:util';

import {
  type ConfigError,
  type ConfigIssue,
  type ConflictError,
  type ConnectionRepository,
  type Clock,
  type EnvironmentRepository,
  type Job,
  type JobId,
  type JobRepository,
  type NotFoundError,
  type Page,
  type ProviderKind,
  type ProviderRef,
  type ProviderRegistry,
  type Result,
  type UnitOfWork,
  type VersionConflictError,
  type Workflow,
  type WorkflowEffect,
  type WorkflowId,
  type WorkflowQuery,
  type WorkflowRepository,
  type WorkflowRun,
  type WorkflowRunId,
  type WorkflowRunQuery,
  type WorkflowRunRepository,
  type WorkflowStarts,
  WorkflowSpec,
  cancelWorkflowRun,
  configErrorFromZod,
  decideApproval,
  err,
  heldJobIds,
  isHeld,
  isSchedulable,
  mapSecrets,
  SecretFields,
  newWorkflowId,
  nonAtomicUnitOfWork,
  ok,
  startIdentity,
  validateWorkflowGraph,
} from '@cloud-trigger/core';

import { loadTrigger, unknownEnvironment } from './config-validation.js';
import type { JobService } from './job-service.js';
import { nestingIssues } from './nesting.js';
import { containsRedacted } from './redacted.js';
import { StartGraph } from './start-graph.js';
import type { WorkflowRuntime } from './workflow-runtime.js';

export interface InlineJobChange {
  readonly node: string;
  readonly jobId: JobId;
  readonly change: 'created' | 'updated' | 'deleted' | 'adopted';
}

export interface WorkflowServiceDeps {
  readonly workflows: WorkflowRepository;
  readonly workflowRuns: WorkflowRunRepository;
  readonly jobs: JobRepository;
  readonly environments?: EnvironmentRepository | undefined;
  readonly connections?: ConnectionRepository | undefined;
  readonly registry: ProviderRegistry;
  readonly clock: Clock;
  readonly jobService: JobService;
  readonly runtime: WorkflowRuntime;
  readonly unitOfWork?: UnitOfWork | undefined;
}

export interface OrphanPage {
  readonly limit: number;
  readonly after?: WorkflowRunId | undefined;
}

export interface ExpandJobRequest {
  readonly jobId: JobId;
  readonly expectedVersion: number;
  readonly step: string;
  readonly workflow: unknown;
}

export type SaveWorkflowError = ConfigError | ConflictError | NotFoundError | VersionConflictError;

class ExpandRolledBack extends Error {
  constructor(readonly error: SaveWorkflowError) {
    super(error.message);
  }
}

const unwrap = <T>(result: Result<T, SaveWorkflowError>): T => {
  if (result.isErr()) {
    throw new ExpandRolledBack(result.error);
  }

  return result.value;
};

const MAX_JOB_NAME = 200;
const HOLD_SETTLE_MS = 60_000;

const invalid = (issues: ConfigIssue[]): ConfigError => ({
  code: 'invalid_config',
  message: 'Invalid workflow',
  issues,
});
const notFound = (what: string, id: string): NotFoundError => ({
  code: 'not_found',
  message: `${what} ${id} not found`,
});
const conflict = (message: string): ConflictError => ({ code: 'conflict', message });

const scheduleChanged = (current: Workflow, spec: WorkflowSpec): boolean =>
  !isDeepStrictEqual(spec.schedule, current.schedule) || spec.enabled !== current.enabled;

const manualTrigger = { type: 'manual', config: {} } as const;

const startsLike = (job: Job, schedule: WorkflowSpec['schedule']): boolean =>
  job.trigger.type === manualTrigger.type
    ? schedule === null
    : isDeepStrictEqual(schedule, job.trigger);

const redactedIssues = (fields: SecretFields, spec: WorkflowSpec): ConfigIssue[] => {
  const unresolved = (kind: ProviderKind, ref: ProviderRef, path: string): ConfigIssue[] => {
    let found = false;
    mapSecrets(fields.schema(kind, ref.type), ref.config, (secret) => {
      found ||= containsRedacted(secret);

      return secret;
    });

    return found
      ? [
          {
            path: `${path}.config`,
            message: 'A *** value has no stored secret here; enter it or use {{secret:NAME}}',
          },
        ]
      : [];
  };

  return [
    ...(spec.schedule ? unresolved('trigger', spec.schedule, 'schedule') : []),
    ...spec.nodes.flatMap((node, index) => {
      if (node.kind !== 'inline') {
        return [];
      }
      const path = `nodes.${index}.job`;

      return [
        ...unresolved('target', node.job.target, `${path}.target`),
        ...unresolved('input', node.job.input, `${path}.input`),
        ...node.job.notifications.flatMap(({ notifier }, i) =>
          unresolved('notifier', notifier, `${path}.notifications.${i}.notifier`),
        ),
      ];
    }),
  ];
};

const FRESH_SCHEDULE = { lastFiredAt: null, fireCount: 0 } as const;

const prefixIssues = (prefix: string, error: ConfigError): ConfigIssue[] =>
  error.issues.map((issue) => ({
    path: issue.path ? `${prefix}.${issue.path}` : prefix,
    message: issue.message,
  }));

interface ValidWorkflow {
  readonly spec: WorkflowSpec;
  readonly nextFireAt: Date | null;
  readonly starts: WorkflowStarts;
}

const NO_STARTS: WorkflowStarts = {
  upstreamJobIds: [],
  upstreamWorkflowIds: [],
  eventSource: null,
  connectionRefs: [],
};

export class WorkflowService {
  readonly #starts: StartGraph;
  readonly #fields: SecretFields;

  constructor(private readonly deps: WorkflowServiceDeps) {
    this.#starts = new StartGraph(deps);
    this.#fields = new SecretFields(deps.registry);
  }

  list(query: WorkflowQuery): Promise<Page<Workflow>> {
    return this.deps.workflows.list(query);
  }

  async get(id: WorkflowId): Promise<Result<Workflow, NotFoundError>> {
    const workflow = await this.deps.workflows.get(id);

    return workflow ? ok(workflow) : err(notFound('Workflow', id));
  }

  async #validate(
    raw: unknown,
    self: { readonly identity: string; readonly id?: WorkflowId },
    fired: Pick<Workflow, 'lastFiredAt' | 'fireCount'>,
  ): Promise<Result<ValidWorkflow, ConfigError>> {
    const parsed = WorkflowSpec.safeParse(raw);
    if (!parsed.success) {
      return err(configErrorFromZod(parsed.error, 'workflow'));
    }
    const spec = parsed.data;
    const graph = validateWorkflowGraph(spec);
    if (graph.isErr()) {
      return err(graph.error);
    }
    const issues: ConfigIssue[] = await unknownEnvironment(
      this.deps.environments,
      spec.environment,
    );
    issues.push(...redactedIssues(this.#fields, spec));
    for (const [index, node] of spec.nodes.entries()) {
      if (node.kind === 'job' && !(await this.deps.jobs.get(node.jobId))) {
        issues.push({ path: `nodes.${index}.jobId`, message: `Job ${node.jobId} does not exist` });
      }
    }
    issues.push(...(await nestingIssues(this.deps.workflows, spec, self.id)));
    let nextFireAt: Date | null = null;
    let starts: WorkflowStarts = NO_STARTS;
    if (spec.schedule) {
      const bound = await loadTrigger(
        this.deps.registry,
        this.deps.connections,
        { trigger: spec.schedule },
        spec.environment,
      );
      if (bound.isErr()) {
        issues.push(
          ...bound.error.issues.map(({ path, message }) => ({
            path: path.replace(/^trigger/, 'schedule'),
            message,
          })),
        );
      } else {
        const upstream = await this.#starts.check(
          bound.value.upstream?.() ?? [],
          { noun: 'workflow', ids: [self.identity, ...(self.id ? [self.id] : [])] },
          'schedule.config',
        );
        if (upstream.isErr()) {
          issues.push(...upstream.error);
        } else {
          starts = {
            upstreamJobIds: [...upstream.value.upstreamJobIds],
            upstreamWorkflowIds: [...upstream.value.upstreamWorkflowIds],
            eventSource: bound.value.source ? spec.schedule.type : null,
            connectionRefs: spec.schedule.connection ? [spec.schedule.connection] : [],
          };
        }
        if (spec.enabled) {
          nextFireAt = bound.value.nextFireAt({
            after: this.deps.clock.now(),
            lastFiredAt: fired.lastFiredAt,
            fireCount: fired.fireCount,
            jobId: self.identity,
          });
        }
      }
    }

    return issues.length > 0 ? err(invalid(issues)) : ok({ spec, nextFireAt, starts });
  }

  #inlineSpec(spec: WorkflowSpec, key: string) {
    const index = spec.nodes.findIndex((node) => node.key === key);
    const node = spec.nodes[index];
    if (node?.kind !== 'inline') {
      return undefined;
    }

    return {
      index,
      spec: {
        ...node.job,
        environment: node.job.environment ?? spec.environment,
        name: `${spec.name} · ${node.label ?? node.key}`.slice(0, MAX_JOB_NAME).trim(),
        enabled: true,
        trigger: manualTrigger,
      },
    };
  }

  async #syncInlineJobs(
    id: WorkflowId,
    spec: WorkflowSpec,
    previous: Readonly<Record<string, JobId>>,
    applied: InlineJobChange[],
    except?: string,
  ): Promise<Result<Record<string, JobId>, SaveWorkflowError>> {
    const next: Record<string, JobId> = {};
    const created: JobId[] = [];
    for (const node of spec.nodes) {
      const inline = this.#inlineSpec(spec, node.key);
      if (!inline || node.key === except) {
        continue;
      }
      const existingId = previous[node.key];
      const existing = existingId === undefined ? undefined : await this.deps.jobs.get(existingId);
      const saved = existing
        ? await this.deps.jobService.update(existing.id, inline.spec, existing.version, {
            asWorkflow: true,
          })
        : await this.deps.jobService.create(inline.spec, { workflowId: id });
      if (saved.isErr()) {
        for (const jobId of created) {
          await this.deps.jobService.delete(jobId, { asWorkflow: true });
          applied.splice(
            applied.findIndex((change) => change.jobId === jobId),
            1,
          );
        }

        return saved.error.code === 'invalid_config'
          ? err(invalid(prefixIssues(`nodes.${inline.index}.job`, saved.error)))
          : err(saved.error);
      }
      if (!existing) {
        created.push(saved.value.id);
      }
      applied.push({
        node: node.key,
        jobId: saved.value.id,
        change: existing ? 'updated' : 'created',
      });
      next[node.key] = saved.value.id;
    }
    for (const [key, jobId] of Object.entries(previous)) {
      if (next[key] === undefined) {
        await this.#deleteInlineJob(id, key, jobId, applied);
      }
    }

    return ok(next);
  }

  async #deleteInlineJob(
    workflowId: WorkflowId,
    node: string,
    jobId: JobId,
    applied: InlineJobChange[],
  ): Promise<void> {
    if ((await this.deps.jobs.get(jobId))?.workflowId !== workflowId) {
      return;
    }
    const deleted = await this.deps.jobService.delete(jobId, { asWorkflow: true });
    if (deleted.isOk() && deleted.value) {
      applied.push({ node, jobId, change: 'deleted' });
    }
  }

  async create(
    raw: unknown,
    applied: InlineJobChange[] = [],
  ): Promise<Result<Workflow, SaveWorkflowError>> {
    const id = newWorkflowId();
    const validated = await this.#validate(raw, { identity: id }, FRESH_SCHEDULE);
    if (validated.isErr()) {
      return err(validated.error);
    }
    const { spec, nextFireAt, starts } = validated.value;
    const inline = await this.#syncInlineJobs(id, spec, {}, applied);
    if (inline.isErr()) {
      return err(inline.error);
    }
    const held = await this.#hold(id, heldJobIds(spec));
    if (held.isErr()) {
      await this.#discardInlineJobs(applied);

      return err(held.error);
    }
    const now = this.deps.clock.now();
    const workflow: Workflow = {
      ...spec,
      id,
      ...starts,
      inlineJobIds: inline.value,
      expandedFrom: null,
      expandedFromName: null,
      nextFireAt,
      ...FRESH_SCHEDULE,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    await this.deps.workflows.insert(workflow);

    return ok(workflow);
  }

  async #inStartEnvironment(raw: unknown, job: Job): Promise<unknown> {
    const parsed = WorkflowSpec.safeParse(raw);
    if (!parsed.success || !parsed.data.schedule?.connection || parsed.data.environment !== null) {
      return raw;
    }

    return { ...parsed.data, environment: await this.deps.jobService.environmentOf(job) };
  }

  async #expandable(
    request: ExpandJobRequest,
  ): Promise<Result<Job, ConflictError | NotFoundError | VersionConflictError>> {
    const job = await this.deps.jobs.get(request.jobId);
    if (!job) {
      return err(notFound('Job', request.jobId));
    }
    if (job.workflowId !== null) {
      return err(conflict(`Job ${job.id} already belongs to workflow ${job.workflowId}`));
    }
    if (job.version !== request.expectedVersion) {
      return err({
        code: 'version_conflict',
        message: `Job ${job.id} was modified concurrently`,
      });
    }
    if (isHeld(job)) {
      return err(conflict(`Job ${job.id} runs as a step of workflow ${job.heldBy.join(', ')}`));
    }

    return ok(job);
  }

  async createFromJob(
    request: ExpandJobRequest,
    applied: InlineJobChange[] = [],
  ): Promise<Result<Workflow, SaveWorkflowError>> {
    const expandable = await this.#expandable(request);
    if (expandable.isErr()) {
      return err(expandable.error);
    }
    const job = expandable.value;
    const validated = await this.#validate(
      await this.#inStartEnvironment(request.workflow, job),
      { identity: job.id },
      job.schedule,
    );
    if (validated.isErr()) {
      return err(validated.error);
    }
    const { spec } = validated.value;
    const issues = [
      ...(this.#inlineSpec(spec, request.step)
        ? []
        : [{ path: 'nodes', message: `No inline step has the key "${request.step}"` }]),
      ...spec.nodes.flatMap((node, index) =>
        node.kind === 'job' && node.jobId === job.id
          ? [
              {
                path: `nodes.${index}.jobId`,
                message: `This job is becoming the step "${request.step}"`,
              },
            ]
          : [],
      ),
    ];
    if (issues.length > 0) {
      return err(invalid(issues));
    }
    const nextFireAt =
      spec.enabled && isSchedulable(job) && startsLike(job, spec.schedule)
        ? job.schedule.nextFireAt
        : validated.value.nextFireAt;

    return this.#expand(job, request.step, { ...validated.value, nextFireAt }, applied);
  }

  async #expand(
    job: Job,
    step: string,
    { spec, nextFireAt, starts }: ValidWorkflow,
    applied: InlineJobChange[],
  ): Promise<Result<Workflow, SaveWorkflowError>> {
    const unitOfWork = this.deps.unitOfWork ?? nonAtomicUnitOfWork;
    const id = newWorkflowId();
    let adopted: Job | undefined;
    const write = async (): Promise<Workflow> => {
      const others = unwrap(await this.#syncInlineJobs(id, spec, {}, applied, step));
      const inlineJobIds = { ...others, [step]: job.id };
      unwrap(await this.#hold(id, heldJobIds(spec)));
      const now = this.deps.clock.now();
      const draft: Workflow = {
        ...spec,
        enabled: false,
        id,
        ...starts,
        inlineJobIds,
        expandedFrom: job.id,
        expandedFromName: job.name,
        nextFireAt: null,
        lastFiredAt: job.schedule.lastFiredAt,
        fireCount: job.schedule.fireCount,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      await this.deps.workflows.insert(draft);
      const inline = this.#inlineSpec(spec, step);
      if (!inline) {
        throw new Error(`Step ${step} disappeared while expanding job ${job.id}`);
      }
      const moved = await this.deps.jobService.adopt(job, inline.spec, {
        workflowId: id,
        active: spec.enabled,
      });
      adopted = unwrap(
        moved.mapErr((error) =>
          error.code === 'invalid_config'
            ? invalid(prefixIssues(`nodes.${inline.index}.job`, error))
            : error,
        ),
      );
      applied.push({ node: step, jobId: job.id, change: 'adopted' });

      return spec.enabled
        ? unwrap(
            await this.deps.workflows.update(
              id,
              { spec, inlineJobIds, nextFireAt, updatedAt: now },
              draft.version,
            ),
          )
        : draft;
    };
    try {
      return ok(await unitOfWork.transaction(write));
    } catch (error: unknown) {
      if (!unitOfWork.atomic) {
        await this.#undoExpand(id, job, adopted, spec, applied);
      }
      applied.length = 0;
      if (!(error instanceof ExpandRolledBack)) {
        throw error;
      }

      return err(error.error);
    }
  }

  async #undoExpand(
    id: WorkflowId,
    job: Job,
    adopted: Job | undefined,
    spec: WorkflowSpec,
    applied: InlineJobChange[],
  ): Promise<void> {
    await this.deps.workflows.delete(id);
    await this.#releaseUnneeded(id, heldJobIds(spec));
    if (adopted) {
      await this.deps.jobService.undoAdopt(job, adopted);
    }
    await this.#discardInlineJobs(applied);
  }

  async update(
    id: WorkflowId,
    raw: unknown,
    expectedVersion: number,
    applied: InlineJobChange[] = [],
  ): Promise<Result<Workflow, SaveWorkflowError>> {
    const current = await this.deps.workflows.get(id);
    if (!current) {
      return err(notFound('Workflow', id));
    }
    if (current.version !== expectedVersion) {
      return err({ code: 'version_conflict', message: `Workflow ${id} was modified concurrently` });
    }
    const validated = await this.#validate(raw, { identity: startIdentity(current), id }, current);
    if (validated.isErr()) {
      return err(validated.error);
    }
    const { spec, nextFireAt, starts } = validated.value;
    const before = heldJobIds(current);
    const after = heldJobIds(spec);
    const held = await this.#hold(id, after);
    if (held.isErr()) {
      return err(held.error);
    }
    const inline = await this.#syncInlineJobs(id, spec, current.inlineJobIds, applied);
    if (inline.isErr()) {
      await this.#releaseUnneeded(id, after);

      return err(inline.error);
    }
    const reschedule = scheduleChanged(current, spec)
      ? {
          nextFireAt,
          basedOn: { nextFireAt: current.nextFireAt, fireCount: current.fireCount },
        }
      : {};

    const updated = await this.deps.workflows.update(
      id,
      { spec, starts, inlineJobIds: inline.value, ...reschedule, updatedAt: this.deps.clock.now() },
      expectedVersion,
    );
    if (updated.isOk()) {
      await this.#restoreHolds(id, after);
    }
    await this.#releaseUnneeded(id, [...before, ...after]);

    return updated;
  }

  async delete(id: WorkflowId, applied: InlineJobChange[] = []): Promise<boolean> {
    const current = await this.deps.workflows.get(id);
    if (!current) {
      return false;
    }
    for (const [node, jobId] of Object.entries(current.inlineJobIds)) {
      await this.#deleteInlineJob(id, node, jobId, applied);
    }

    const deleted = await this.deps.workflows.delete(id);
    await this.#releaseUnneeded(id, heldJobIds(current));

    return deleted;
  }

  async #hold(id: WorkflowId, jobIds: readonly JobId[]): Promise<Result<void, SaveWorkflowError>> {
    const held: JobId[] = [];
    for (const jobId of jobIds) {
      const result = await this.deps.jobService.hold(jobId, id);
      if (result.isErr()) {
        await this.#releaseUnneeded(id, held);

        return err(result.error);
      }
      held.push(jobId);
    }

    return ok(undefined);
  }

  async #releaseUnneeded(id: WorkflowId, jobIds: readonly JobId[]): Promise<void> {
    const needed = await this.#neededHolds(id);
    const released = [...new Set(jobIds)].filter((jobId) => !needed.has(jobId));
    for (const jobId of released) {
      await this.deps.jobService.release(jobId, id);
    }
    await this.#restoreHolds(id, released);
  }

  async #neededHolds(id: WorkflowId): Promise<ReadonlySet<JobId>> {
    const stored = await this.deps.workflows.get(id);

    return new Set(stored ? heldJobIds(stored) : []);
  }

  async #restoreHolds(id: WorkflowId, jobIds: readonly JobId[]): Promise<void> {
    if (jobIds.length === 0) {
      return;
    }
    const needed = await this.#neededHolds(id);
    for (const jobId of jobIds.filter((candidate) => needed.has(candidate))) {
      await this.deps.jobService.hold(jobId, id);
    }
  }

  async releaseStaleHolds(): Promise<number> {
    const settledBefore = this.deps.clock.now().getTime() - HOLD_SETTLE_MS;
    let released = 0;
    for (const job of await this.deps.jobs.findHeld()) {
      if (job.updatedAt.getTime() > settledBefore) {
        continue;
      }
      for (const holder of job.heldBy) {
        const workflow = await this.deps.workflows.get(holder);
        if (!workflow || !heldJobIds(workflow).includes(job.id)) {
          await this.deps.jobService.release(job.id, holder);
          await this.#restoreHolds(holder, [job.id]);
          released++;
        }
      }
    }

    return released;
  }

  async #discardInlineJobs(applied: InlineJobChange[]): Promise<void> {
    for (const { jobId, change } of applied) {
      if (change === 'created') {
        await this.deps.jobService.delete(jobId, { asWorkflow: true });
      }
    }
    applied.length = 0;
  }

  async start(id: WorkflowId): Promise<Result<WorkflowRun, NotFoundError | ConflictError>> {
    const workflow = await this.deps.workflows.get(id);
    if (!workflow) {
      return err(notFound('Workflow', id));
    }
    if (!workflow.enabled) {
      return err(conflict(`Workflow ${id} is disabled`));
    }
    const run = await this.deps.runtime.start(workflow, { reason: 'manual' });

    return run ? ok(run) : err(conflict('Workflow run already exists'));
  }

  listRuns(query: WorkflowRunQuery): Promise<Page<WorkflowRun>> {
    return this.deps.workflowRuns.list(query);
  }

  async getRun(id: WorkflowRunId): Promise<Result<WorkflowRun, NotFoundError>> {
    const run = await this.deps.workflowRuns.get(id);

    return run ? ok(run) : err(notFound('Workflow run', id));
  }

  async decide(
    id: WorkflowRunId,
    node: string,
    p: { approved: boolean; by: string; reason?: string | undefined },
  ): Promise<Result<WorkflowRun, NotFoundError | ConflictError>> {
    if (!(await this.deps.workflowRuns.get(id))) {
      return err(notFound('Workflow run', id));
    }
    const changed = await this.deps.runtime.mutate(id, (run) =>
      decideApproval(run, node, { ...p, now: this.deps.clock.now() }),
    );

    return changed ? ok(changed.run) : err(conflict(`Node "${node}" is not waiting for approval`));
  }

  async cancel(id: WorkflowRunId): Promise<Result<WorkflowRun, NotFoundError | ConflictError>> {
    if (!(await this.deps.workflowRuns.get(id))) {
      return err(notFound('Workflow run', id));
    }
    const changed = await this.deps.runtime.mutate(id, (run) =>
      cancelWorkflowRun(run, this.deps.clock.now()),
    );
    if (!changed) {
      return err(conflict('Workflow run has already finished'));
    }
    await this.#cancelSteps(changed.cancels);

    return ok(changed.run);
  }

  async #cancelSteps(effects: readonly WorkflowEffect[]): Promise<void> {
    for (const effect of effects) {
      if (effect.type === 'cancel_run') {
        await this.deps.jobService.cancelRun(effect.runId);
      } else if (effect.type === 'cancel_workflow_run') {
        await this.cancel(effect.workflowRunId);
      }
    }
  }

  async cancelOrphans(page: OrphanPage): Promise<WorkflowRunId | undefined> {
    const children = await this.deps.workflowRuns.findRunningChildren(page);
    for (const child of children) {
      const parent = child.parentNode && (await this.deps.workflowRuns.get(child.parentNode.runId));
      if (parent?.status !== 'running') {
        await this.cancel(child.id);
      }
    }

    return children.length < page.limit ? undefined : children.at(-1)?.id;
  }
}
