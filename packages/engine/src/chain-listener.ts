import {
  type FinishedRun,
  type Job,
  type SkippedRun,
  type TriggerEvent,
  type WorkflowRunRepository,
  assertNever,
  parentSnapshotOf,
} from '@cloud-trigger/core';

import type { Followers } from './followers.js';
import type { RunLifecycleListener } from './lifecycle.js';

export interface ChainListenerDeps {
  readonly followers: Followers;
  readonly workflowRuns: WorkflowRunRepository;
}

const eventFor = (run: FinishedRun | SkippedRun): TriggerEvent | undefined => {
  switch (run.status) {
    case 'succeeded':
    case 'failed':
    case 'timed_out':
      return { kind: 'run_finished', jobId: run.jobId, runId: run.id, status: run.status };
    case 'cancelled':
    case 'skipped':
      return undefined;
    default:
      return assertNever(run);
  }
};

export class ChainListener implements RunLifecycleListener {
  constructor(private readonly deps: ChainListenerDeps) {}

  async onRunFinished(run: FinishedRun | SkippedRun, job: Job | undefined): Promise<void> {
    const event = eventFor(run);
    const isSharedStep = run.workflow !== null && job?.workflowId === null;
    if (!event || !job || isSharedStep) {
      return;
    }
    const workflowRun = run.workflow
      ? await this.deps.workflowRuns.get(run.workflow.runId)
      : undefined;
    if (workflowRun?.parentNode) {
      return;
    }
    const steps = new Set(Object.values(workflowRun?.jobIds ?? {}));
    await this.deps.followers.start({
      id: job.id,
      runId: run.id,
      event,
      parent: parentSnapshotOf(run),
      except: (jobId) => steps.has(jobId),
    });
  }
}
