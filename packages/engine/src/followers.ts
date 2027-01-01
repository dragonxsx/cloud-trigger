import {
  type Clock,
  type GroupRepository,
  type Job,
  type JobId,
  type JobRepository,
  type Logger,
  type ParentSnapshot,
  type ParentWorkflow,
  type ProviderRegistry,
  type RunRepository,
  type TriggerEvent,
  type TriggerRef,
  type Workflow,
  type WorkflowId,
  type WorkflowRepository,
  type WorkflowRun,
  type WorkflowStart,
  isSchedulable,
  newPendingRun,
  newRunId,
  startIdentity,
} from '@cloud-trigger/core';

import { PolicyResolver } from './policies.js';

export interface FollowersDeps {
  readonly jobs: JobRepository;
  readonly workflows: WorkflowRepository;
  readonly runs: RunRepository;
  readonly registry: ProviderRegistry;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly groups?: GroupRepository | undefined;
}

export type StartWorkflow = (
  workflow: Workflow,
  start: WorkflowStart,
  opts: { readonly durableKey: boolean },
) => Promise<WorkflowRun | undefined>;

export interface Upstreamed {
  readonly id: JobId | WorkflowId;
  readonly runId: string;
  readonly event: TriggerEvent;
  readonly parent?: ParentSnapshot | undefined;
  readonly parentWorkflow?: ParentWorkflow | undefined;
  readonly except?: ((jobId: JobId) => boolean) | undefined;
}

export const chainKey = (parentRunId: string, childId: string) => `chain:${parentRunId}:${childId}`;

const isRetried = (upstream: Upstreamed): boolean => upstream.parentWorkflow !== undefined;

export class Followers {
  readonly #policies: PolicyResolver;

  constructor(
    private readonly deps: FollowersDeps,
    private readonly startWorkflow: StartWorkflow,
  ) {
    this.#policies = new PolicyResolver(deps.groups, deps.clock);
  }

  async start(upstream: Upstreamed): Promise<void> {
    for (const job of await this.deps.jobs.findDependants(upstream.id)) {
      if (
        isSchedulable(job) &&
        upstream.except?.(job.id) !== true &&
        this.#follows(job.trigger, upstream.event)
      ) {
        await this.#startJob(job, upstream);
      }
    }
    for (const workflow of await this.deps.workflows.findDependants(upstream.id)) {
      if (
        workflow.enabled &&
        workflow.schedule !== null &&
        this.#follows(workflow.schedule, upstream.event)
      ) {
        await this.startWorkflow(
          workflow,
          {
            reason: 'chained',
            idempotencyKey: chainKey(upstream.runId, startIdentity(workflow)),
            parent: upstream.parent,
            parentWorkflow: upstream.parentWorkflow,
          },
          { durableKey: isRetried(upstream) },
        );
      }
    }
  }

  #follows(ref: TriggerRef, event: TriggerEvent): boolean {
    const trigger = this.deps.registry
      .get('trigger', ref.type)
      .andThen((provider) => provider.bind(ref.config));

    return trigger.isOk() && trigger.value.matches?.(event) === true;
  }

  async #startJob(job: Job, upstream: Upstreamed): Promise<void> {
    const now = this.deps.clock.now();
    const { policy } = await this.#policies.resolve(job);
    const inserted = await this.deps.runs.insert(
      newPendingRun({
        id: newRunId(),
        job,
        reason: 'chained',
        scheduledAt: now,
        idempotencyKey: chainKey(upstream.runId, job.id),
        parent: upstream.parent ?? null,
        parentWorkflow: upstream.parentWorkflow ?? null,
        sla: policy.sla,
        now,
      }),
      { durableKey: isRetried(upstream) },
    );
    if (inserted.isOk()) {
      this.deps.logger.info('Chained run queued', {
        parentRunId: upstream.runId,
        jobId: job.id,
        runId: inserted.value.id,
      });
    }
  }
}
