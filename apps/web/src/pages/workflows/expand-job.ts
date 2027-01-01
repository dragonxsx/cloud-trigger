import { type JobPolicyPatch, effectivePolicy } from '@cloud-trigger/core';

import type { JobDto } from '../../lib/api';
import { addStep } from '../../lib/workflow-edit';
import { type Follower, addFollowers } from './followers';
import { type WorkflowFormValues, blankWorkflow } from './workflow-values';

export const EXPANDED_STEP = 'first';

type InheritedPolicy = JobPolicyPatch | undefined;

export function workflowFromJob({
  job,
  inherited,
  groupEnvironment = null,
  followers = [],
  addBlankStep = true,
}: {
  readonly job: JobDto;
  readonly inherited?: InheritedPolicy;
  readonly groupEnvironment?: string | null;
  readonly followers?: readonly Follower[];
  readonly addBlankStep?: boolean;
}): WorkflowFormValues {
  const first = {
    nodes: [
      {
        key: EXPANDED_STEP,
        kind: 'inline' as const,
        job: {
          description: job.description,
          tags: job.tags,
          groupId: job.groupId,
          environment: job.environment,
          input: job.input,
          target: job.target,
          notifications: job.notifications,
          policy: job.policy,
        },
      },
    ],
    edges: [],
  };
  const { overlap } = effectivePolicy(job.policy, inherited);

  return {
    ...blankWorkflow,
    ...addFollowers(
      addBlankStep ? addStep(first, 'inline', { after: EXPANDED_STEP }).graph : first,
      EXPANDED_STEP,
      followers,
    ),
    name: job.name,
    environment: job.trigger.connection ? (job.environment ?? groupEnvironment) : null,
    enabled: job.enabled && job.pausedReason === null,
    schedule: job.trigger.type === 'manual' ? null : job.trigger,
    overlap: overlap === 'allow' ? 'allow' : 'forbid',
    fromJob: { jobId: job.id, expectedVersion: job.version, step: EXPANDED_STEP },
  };
}

export function lostOnExpand(job: Pick<JobDto, 'policy'>, inherited: InheritedPolicy): string[] {
  const policy = effectivePolicy(job.policy, inherited);

  return [
    ...(policy.misfire.mode === 'run_once'
      ? []
      : ['After downtime, missed start times are always caught up with a single run.']),
    ...(policy.overlap === 'buffer_one' || policy.overlap === 'replace'
      ? ['A start that is due while a run is active is skipped.']
      : []),
    ...(policy.pauseAfterConsecutiveFailures === undefined
      ? []
      : ['Failures in a row no longer stop the schedule.']),
  ];
}
