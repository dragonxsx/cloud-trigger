import {
  type Clock,
  type FinishedRun,
  type GroupRepository,
  type JobRepository,
  type Logger,
  type NodeOutcome,
  type ProviderRegistry,
  type RunRepository,
  type SkippedRun,
  type Transition,
  type Workflow,
  type WorkflowEffect,
  type WorkflowNodeRef,
  type WorkflowRepository,
  type WorkflowRun,
  type WorkflowRunId,
  type WorkflowRunRepository,
  type WorkflowStart,
  assertNever,
  completeNode,
  newPendingRun,
  newWorkflowRunId,
  nodeJobIds,
  parentSnapshotOf,
  parentWorkflowOf,
  parentsOf,
  startWorkflowRun,
} from '@cloud-trigger/core';

import { Followers } from './followers.js';
import type { RunLifecycleListener } from './lifecycle.js';
import { PolicyResolver } from './policies.js';

export interface WorkflowRuntimeDeps {
  readonly jobs: JobRepository;
  readonly workflows: WorkflowRepository;
  readonly registry: ProviderRegistry;
  readonly runs: RunRepository;
  readonly workflowRuns: WorkflowRunRepository;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly groups?: GroupRepository | undefined;
}

export const workflowNodeKey = (workflowRunId: string, node: string) =>
  `wf:${workflowRunId}:${node}`;
export const childWorkflowKey = (workflowRunId: string, node: string) =>
  `wfchild:${workflowRunId}:${node}`;
export const workflowScheduleKey = (workflowId: string, at: Date) =>
  `wfsched:${workflowId}:${at.toISOString()}`;

const MAX_CAS_ATTEMPTS = 8;

export const outcomeOf = (run: FinishedRun | SkippedRun): NodeOutcome => {
  switch (run.status) {
    case 'succeeded':
      return 'succeeded';
    case 'failed':
    case 'timed_out':
    case 'skipped':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    default:
      return assertNever(run);
  }
};

export class WorkflowRuntime {
  readonly followers: Followers;
  readonly #policies: PolicyResolver;

  constructor(private readonly deps: WorkflowRuntimeDeps) {
    this.#policies = new PolicyResolver(deps.groups, deps.clock);
    this.followers = new Followers(deps, (workflow, start, opts) =>
      this.start(workflow, start, opts),
    );
  }

  prepareStart(
    workflow: Workflow,
    p: WorkflowStart,
    id: WorkflowRunId = newWorkflowRunId(),
  ): Transition {
    return startWorkflowRun(workflow, {
      ...p,
      id,
      jobIds: nodeJobIds(workflow),
      now: this.deps.clock.now(),
    });
  }

  async afterStart(started: Transition): Promise<void> {
    await this.#applyStarts(started.run, started.effects);
    this.deps.logger.info('Workflow started', {
      workflowId: started.run.workflowId,
      workflowRunId: started.run.id,
    });
    await this.handOff(started.run);
  }

  async start(
    workflow: Workflow,
    p: WorkflowStart,
    opts: { readonly durableKey?: boolean } = {},
  ): Promise<WorkflowRun | undefined> {
    const started = this.prepareStart(workflow, p);
    const inserted = await this.deps.workflowRuns.insert(started.run, {
      ...opts,
      serialized: workflow.overlap === 'forbid',
    });
    if (inserted.isErr()) {
      return undefined;
    }
    await this.afterStart(started);

    return started.run;
  }

  async mutate(
    id: WorkflowRunId,
    change: (run: WorkflowRun) => Transition | undefined,
  ): Promise<{ run: WorkflowRun; cancels: readonly WorkflowEffect[] } | undefined> {
    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
      const current = await this.deps.workflowRuns.get(id);
      const next = current && change(current);
      if (!current || !next) {
        return undefined;
      }
      const saved = await this.deps.workflowRuns.update(next.run, current.version);
      if (saved.isOk()) {
        const cancels = await this.#applyStarts(saved.value, next.effects);

        return { run: await this.handOff(saved.value), cancels };
      }
    }
    this.deps.logger.warn('Workflow run kept changing; giving up this update', {
      workflowRunId: id,
    });

    return undefined;
  }

  async handOff(run: WorkflowRun): Promise<WorkflowRun> {
    if (!run.handoffPending) {
      return run;
    }
    if (run.parentNode !== null) {
      await this.#handBack(run, run.parentNode);
    } else if (run.status === 'succeeded' || run.status === 'failed') {
      await this.followers.start({
        id: run.workflowId,
        runId: run.id,
        event: {
          kind: 'workflow_finished',
          workflowId: run.workflowId,
          runId: run.id,
          status: run.status,
        },
        parentWorkflow: parentWorkflowOf(run),
      });
    }
    const cleared = await this.deps.workflowRuns.update(
      { ...run, handoffPending: false },
      run.version,
    );

    return cleared.unwrapOr(run);
  }

  async #handBack(child: WorkflowRun, parent: WorkflowNodeRef): Promise<void> {
    if (child.status === 'running') {
      return;
    }
    const outcome = child.status;
    await this.mutate(parent.runId, (current) =>
      completeNode(current, parent.node, outcome, { runId: child.id, now: this.deps.clock.now() }),
    );
  }

  async #ensureChild(run: WorkflowRun, key: string, childId: WorkflowRunId): Promise<void> {
    const existing = await this.deps.workflowRuns.get(childId);
    if (existing) {
      await this.#handBack(existing, { runId: run.id, node: key });

      return;
    }
    const node = run.graph.nodes.find((candidate) => candidate.key === key);
    const workflow =
      node?.kind === 'workflow' ? await this.deps.workflows.get(node.workflowId) : undefined;
    if (!workflow?.enabled) {
      const reason = workflow ? 'The workflow is disabled' : 'The workflow is missing';
      await this.mutate(run.id, (current) =>
        completeNode(current, key, 'failed', {
          runId: childId,
          reason,
          now: this.deps.clock.now(),
        }),
      );

      return;
    }
    const started = this.prepareStart(
      workflow,
      {
        ...(await this.#inputOf(run, key)),
        reason: 'workflow',
        idempotencyKey: childWorkflowKey(run.id, key),
        parentNode: { runId: run.id, node: key },
        depth: run.depth + 1,
        ...(parentsOf(run.graph, key).length === 0 &&
          run.stepsAvailableAt && { stepsAvailableAt: run.stepsAvailableAt }),
      },
      childId,
    );
    const inserted = await this.deps.workflowRuns.insert(started.run, {
      serialized: workflow.overlap === 'forbid',
    });
    if (inserted.isOk()) {
      await this.afterStart(started);
    }
  }

  async #applyStarts(
    run: WorkflowRun,
    effects: readonly WorkflowEffect[],
  ): Promise<readonly WorkflowEffect[]> {
    const cancels: WorkflowEffect[] = [];
    for (const effect of effects) {
      if (effect.type === 'start_job' || effect.type === 'start_workflow') {
        await this.ensureNodeRun(run, effect.key);
      } else {
        cancels.push(effect);
      }
    }

    return cancels;
  }

  async #inputOf(
    run: WorkflowRun,
    key: string,
  ): Promise<Pick<WorkflowStart, 'parent' | 'parentWorkflow' | 'event'>> {
    const parents = parentsOf(run.graph, key);
    if (parents.length === 0) {
      return {
        parent: run.parent ?? undefined,
        parentWorkflow: run.parentWorkflow ?? undefined,
        event: run.event ?? undefined,
      };
    }
    for (const edge of parents) {
      const state = run.nodes[edge.from];
      const job = state?.runId ? await this.deps.runs.get(state.runId) : undefined;
      if (job) {
        return { parent: parentSnapshotOf(job) };
      }
      const workflow = state?.workflowRunId
        ? await this.deps.workflowRuns.get(state.workflowRunId)
        : undefined;
      if (workflow) {
        return { parentWorkflow: parentWorkflowOf(workflow) };
      }
    }

    return {};
  }

  async ensureNodeRun(run: WorkflowRun, key: string): Promise<void> {
    const state = run.nodes[key];
    if (state?.status === 'queued' && state.workflowRunId !== null) {
      await this.#ensureChild(run, key, state.workflowRunId);

      return;
    }
    const jobId = run.jobIds[key];
    const runId = state?.status === 'queued' ? state.runId : null;
    if (runId === null) {
      return;
    }
    const existing = await this.deps.runs.get(runId);
    if (existing) {
      if (existing.status !== 'pending' && existing.status !== 'running') {
        await this.completeFromRun(existing);
      }

      return;
    }
    const job = jobId === undefined ? undefined : await this.deps.jobs.get(jobId);
    const now = this.deps.clock.now();
    if (!job) {
      await this.mutate(run.id, (current) => completeNode(current, key, 'failed', { runId, now }));

      return;
    }
    const { policy } = await this.#policies.resolve(job);
    const isRoot = parentsOf(run.graph, key).length === 0;
    await this.deps.runs.insert(
      newPendingRun({
        id: runId,
        job,
        reason: 'workflow',
        scheduledAt: now,
        idempotencyKey: workflowNodeKey(run.id, key),
        workflow: { runId: run.id, node: key },
        ...(await this.#inputOf(run, key)),
        ...(isRoot && run.stepsAvailableAt && { availableAt: run.stepsAvailableAt }),
        sla: policy.sla,
        now,
      }),
      { durableKey: true },
    );
  }

  async completeFromRun(run: FinishedRun | SkippedRun): Promise<void> {
    const ref = run.workflow;
    if (!ref) {
      return;
    }
    await this.mutate(ref.runId, (current) =>
      completeNode(current, ref.node, outcomeOf(run), {
        runId: run.id,
        now: this.deps.clock.now(),
      }),
    );
  }
}

export class WorkflowAdvancer implements RunLifecycleListener {
  constructor(private readonly runtime: WorkflowRuntime) {}

  async onRunFinished(run: FinishedRun | SkippedRun): Promise<void> {
    await this.runtime.completeFromRun(run);
  }
}
