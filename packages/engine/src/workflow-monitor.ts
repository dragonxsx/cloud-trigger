import {
  type Clock,
  ENGINE_ORIGIN,
  type Logger,
  SYSTEM_ACTOR,
  type ProviderRegistry,
  type Workflow,
  type WorkflowRepository,
  type WorkflowRunId,
  type WorkflowRunRepository,
  approvalsTimedOutAt,
  startIdentity,
  expireApprovals,
} from '@cloud-trigger/core';

import type { AuditRecorder } from './audit-recorder.js';
import { jitteredAvailableAt } from './fire-plan.js';
import { PollingLoop } from './loop.js';
import { type WorkflowRuntime, workflowScheduleKey } from './workflow-runtime.js';
import type { OrphanPage } from './workflow-service.js';

export interface WorkflowUpkeep {
  readonly releaseStaleHolds: () => Promise<number>;
  readonly cancelOrphans: (page: OrphanPage) => Promise<WorkflowRunId | undefined>;
}

export interface WorkflowMonitorDeps {
  readonly upkeep?: WorkflowUpkeep | undefined;
  readonly workflows: WorkflowRepository;
  readonly workflowRuns: WorkflowRunRepository;
  readonly registry: ProviderRegistry;
  readonly runtime: WorkflowRuntime;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly audit?: AuditRecorder | undefined;
}

export interface WorkflowMonitorOptions {
  readonly intervalMs: number;
  readonly batchSize: number;
}

export class WorkflowMonitor {
  readonly #loop: PollingLoop;
  #repairCursor: WorkflowRunId | undefined;
  #orphanCursor: WorkflowRunId | undefined;

  constructor(
    private readonly deps: WorkflowMonitorDeps,
    private readonly options: WorkflowMonitorOptions,
  ) {
    this.#loop = new PollingLoop(
      'workflow-monitor',
      options.intervalMs,
      () => this.tick(),
      deps.logger,
    );
  }

  start(): void {
    this.#loop.start();
  }

  stop(): Promise<void> {
    return this.#loop.stop();
  }

  async tick(): Promise<boolean> {
    const fired = await this.#fireDue();
    const expired = await this.#expireApprovals();
    await this.#repairQueued();
    await this.#repairHandoffs();
    await this.#releaseStaleHolds();
    this.#orphanCursor = await this.deps.upkeep?.cancelOrphans({
      limit: this.options.batchSize,
      after: this.#orphanCursor,
    });

    return fired + expired >= this.options.batchSize;
  }

  async #fireDue(): Promise<number> {
    const now = this.deps.clock.now();
    const due = await this.deps.workflows.findDue({ now, limit: this.options.batchSize });
    let fired = 0;
    for (const workflow of due) {
      try {
        if (await this.#fire(workflow, now)) {
          fired++;
        }
      } catch (error: unknown) {
        this.deps.logger.error('Could not fire scheduled workflow', {
          workflowId: workflow.id,
          err: error,
        });
      }
    }

    return fired;
  }

  async #fire(workflow: Workflow, now: Date): Promise<boolean> {
    const at = workflow.nextFireAt;
    const schedule = workflow.schedule;
    if (at === null || schedule === null) {
      return false;
    }
    const fireCount = workflow.fireCount + 1;
    const trigger = this.deps.registry
      .get('trigger', schedule.type)
      .andThen((provider) => provider.bind(schedule.config));
    const next = trigger.isOk()
      ? trigger.value.nextFireAt({
          after: now,
          lastFiredAt: at,
          fireCount,
          jobId: startIdentity(workflow),
        })
      : null;
    const advanced = { nextFireAt: next, lastFiredAt: at, fireCount };
    if (await this.#overlaps(workflow)) {
      await this.deps.workflows.fireSchedule({
        id: workflow.id,
        from: at,
        schedule: advanced,
        run: null,
      });
      this.deps.logger.info('Scheduled workflow start skipped; an earlier run is active', {
        workflowId: workflow.id,
        scheduledAt: at,
      });

      return false;
    }
    const started = this.deps.runtime.prepareStart(workflow, {
      reason: 'scheduled',
      idempotencyKey: workflowScheduleKey(workflow.id, at),
      ...(schedule.jitterMs > 0 && {
        stepsAvailableAt: jitteredAvailableAt(now, schedule.jitterMs, next),
      }),
    });
    const inserted = await this.deps.workflows.fireSchedule({
      id: workflow.id,
      from: at,
      schedule: advanced,
      run: started.run,
    });
    if (!inserted) {
      return false;
    }
    if (next === null) {
      this.deps.logger.info('Workflow schedule finished', { workflowId: workflow.id, fireCount });
    }
    await this.deps.runtime.afterStart(started);

    return true;
  }

  async #repairHandoffs(): Promise<void> {
    const pending = await this.deps.workflowRuns.findHandoffPending({
      limit: this.options.batchSize,
    });
    for (const run of pending) {
      await this.deps.runtime.handOff(run);
    }
  }

  async #releaseStaleHolds(): Promise<void> {
    const released = (await this.deps.upkeep?.releaseStaleHolds()) ?? 0;
    if (released > 0) {
      this.deps.logger.warn('Released jobs held by workflows that no longer use them', {
        released,
      });
    }
  }

  async #overlaps(workflow: Workflow): Promise<boolean> {
    if (workflow.overlap === 'allow') {
      return false;
    }
    const active = await this.deps.workflowRuns.list({
      workflowId: workflow.id,
      status: ['running'],
      limit: 1,
    });

    return active.items.length > 0;
  }

  async #expireApprovals(): Promise<number> {
    const now = this.deps.clock.now();
    const runs = await this.deps.workflowRuns.findExpiredApprovals({
      now,
      limit: this.options.batchSize,
    });
    for (const run of runs) {
      const expired = await this.deps.runtime.mutate(run.id, (current) =>
        expireApprovals(current, now),
      );
      if (expired) {
        await this.deps.audit?.record({
          actor: SYSTEM_ACTOR,
          action: 'workflow_run.approval_timeout',
          resource: { type: 'workflow_run', id: run.id, name: run.workflowName },
          outcome: { status: 'succeeded' },
          changes: [],
          changesTruncated: false,
          details: { workflowId: run.workflowId, nodes: approvalsTimedOutAt(expired.run, now) },
          origin: ENGINE_ORIGIN,
        });
      }
    }

    return runs.length;
  }

  async #repairQueued(): Promise<void> {
    const runs = await this.deps.workflowRuns.findWithQueuedNodes({
      limit: this.options.batchSize,
      after: this.#repairCursor,
    });
    this.#repairCursor = runs.length < this.options.batchSize ? undefined : runs.at(-1)?.id;
    for (const run of runs) {
      for (const [key, state] of Object.entries(run.nodes)) {
        if (state.status === 'queued') {
          await this.deps.runtime.ensureNodeRun(run, key);
        }
      }
    }
  }
}
