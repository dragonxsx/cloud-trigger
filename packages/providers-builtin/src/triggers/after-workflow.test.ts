import { describe, expect, it } from 'vitest';

import { afterWorkflowTrigger } from './after-workflow.js';

const workflowId = '0190a000-0000-7000-8000-000000000001';
const finished = (status: 'succeeded' | 'failed', id = workflowId) =>
  ({ kind: 'workflow_finished', workflowId: id, runId: 'r', status }) as const;

describe('after_workflow trigger', () => {
  it('names its upstream workflow and never schedules on its own', () => {
    const trigger = afterWorkflowTrigger.bind({ workflowId })._unsafeUnwrap();
    expect(trigger.upstream?.()).toEqual([{ workflowId, path: 'workflowId' }]);
    expect(
      trigger.nextFireAt({ after: new Date(), lastFiredAt: null, fireCount: 0, jobId: 'j' }),
    ).toBeNull();
  });

  it('matches the configured outcomes of that workflow only', () => {
    const onSuccess = afterWorkflowTrigger.bind({ workflowId })._unsafeUnwrap();
    expect(onSuccess.matches?.(finished('succeeded'))).toBe(true);
    expect(onSuccess.matches?.(finished('failed'))).toBe(false);
    expect(onSuccess.matches?.(finished('succeeded', 'other'))).toBe(false);
    expect(
      onSuccess.matches?.({
        kind: 'run_finished',
        jobId: workflowId,
        runId: 'r',
        status: 'succeeded',
      }),
    ).toBe(false);
    const onAny = afterWorkflowTrigger.bind({ workflowId, on: ['any'] })._unsafeUnwrap();
    expect(onAny.matches?.(finished('failed'))).toBe(true);
  });
});
