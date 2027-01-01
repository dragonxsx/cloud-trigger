import { describe, expect, it } from 'vitest';

import { lostOnExpand, workflowFromJob } from './expand-job';
import { jobDto } from './job-dto.fixture';
import { toWorkflowSpec, validateWorkflow } from './workflow-values';

describe('workflowFromJob', () => {
  it('carries the whole job over as the first step and adds a blank second one', () => {
    const job = jobDto({
      tags: ['orders'],
      environment: 'staging',
      policy: { timeoutMs: 5_000 },
      notifications: [{ on: ['late'], notifier: { type: 'webhook', config: {} } }],
    });
    const values = workflowFromJob({ job });
    expect(values).toMatchObject({
      name: 'Sync orders',
      enabled: true,
      environment: null,
      overlap: 'forbid',
      schedule: job.trigger,
      edges: [{ from: 'first', to: 'step-2', on: 'succeeded' }],
      nodes: [
        {
          key: 'first',
          job: {
            tags: ['orders'],
            environment: 'staging',
            policy: { timeoutMs: 5_000 },
            notifications: job.notifications,
            target: job.target,
          },
        },
        { key: 'step-2', kind: 'inline' },
      ],
    });
    expect(toWorkflowSpec(values).fromJob).toEqual({
      jobId: job.id,
      expectedVersion: 1,
      step: 'first',
    });
  });

  it('keeps the environment a queue trigger connects in', () => {
    const queue = jobDto({
      trigger: { type: 'kafka', config: {}, connection: { key: 'events' } },
    });
    expect(workflowFromJob({ job: queue, groupEnvironment: 'staging' }).environment).toBe(
      'staging',
    );
    expect(workflowFromJob({ job: jobDto(), groupEnvironment: 'staging' }).environment).toBeNull();
  });

  it('maps manual, paused and parallel jobs', () => {
    const job = jobDto({
      trigger: { type: 'manual', config: {} },
      policy: { overlap: 'allow' },
    });
    expect(workflowFromJob({ job: { ...job, pausedReason: 'Paused by user' } })).toMatchObject({
      enabled: false,
      schedule: null,
      overlap: 'allow',
    });
    expect(workflowFromJob({ job: jobDto(), inherited: { overlap: 'allow' } }).overlap).toBe(
      'allow',
    );
  });

  it('cannot be saved without the step the job becomes', () => {
    const values = workflowFromJob({ job: jobDto() });
    expect(
      validateWorkflow({ ...values, nodes: values.nodes.slice(1), edges: [] })['edges'],
    ).toMatch(/first/);
  });
});

describe('lostOnExpand', () => {
  it('lists only the settings a workflow start does not have', () => {
    expect(lostOnExpand(jobDto(), undefined)).toEqual([]);
    expect(
      lostOnExpand(jobDto({ policy: { misfire: { mode: 'run_all' } } }), {
        overlap: 'buffer_one',
        pauseAfterConsecutiveFailures: 3,
      }),
    ).toHaveLength(3);
  });
});
