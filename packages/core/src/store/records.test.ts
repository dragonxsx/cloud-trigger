import { describe, expect, it } from 'vitest';

import { JobId, RunId, WorkflowId, WorkflowRunId } from '../domain/ids.js';
import type { FinishedRun } from '../domain/run.js';
import { newPendingRun, skipRun } from '../domain/run.js';
import type { TargetResult } from '../domain/target-result.js';
import type { NodeState, WorkflowRun } from '../domain/workflow-run.js';
import {
  UNKNOWN_FAILURE,
  failureGroup,
  failureKeyOf,
  overlapSlotKey,
  userEditableJobFields,
  workflowRunIndex,
} from './records.js';

const at = (iso: string) => new Date(`2026-01-01T${iso}Z`);

const node = (status: NodeState['status'], deadline: Date | null = null): NodeState => ({
  status,
  runId: null,
  workflowRunId: null,
  deadline,
  decidedBy: null,
  reason: null,
  finishedAt: null,
});

const run = (status: WorkflowRun['status'], nodes: Record<string, NodeState>): WorkflowRun => ({
  id: WorkflowRunId.parse('0190a0f0-0000-7000-8000-000000000001'),
  workflowId: WorkflowId.parse('0190a0f0-0000-7000-8000-000000000002'),
  workflowName: 'flow',
  workflowVersion: 1,
  status,
  reason: 'manual',
  idempotencyKey: null,
  graph: { nodes: [], edges: [] },
  jobIds: {},
  nodes,
  event: null,
  parent: null,
  parentWorkflow: null,
  parentNode: null,
  depth: 0,
  stepsAvailableAt: null,
  handoffPending: false,
  startedAt: at('00:00:00'),
  finishedAt: null,
  version: 1,
  createdAt: at('00:00:00'),
  updatedAt: at('00:00:00'),
});

describe('workflowRunIndex', () => {
  it('flags queued nodes and the earliest approval deadline of a running run', () => {
    expect(
      workflowRunIndex(
        run('running', {
          a: node('queued'),
          b: node('waiting_approval', at('02:00:00')),
          c: node('waiting_approval', at('01:00:00')),
          d: node('waiting_approval'),
        }),
      ),
    ).toEqual({ hasQueued: true, approvalDeadline: at('01:00:00') });
  });

  it('indexes nothing once the run has finished', () => {
    expect(
      workflowRunIndex(
        run('cancelled', { a: node('queued'), b: node('waiting_approval', at('01:00:00')) }),
      ),
    ).toEqual({ hasQueued: false, approvalDeadline: null });
  });
});

describe('userEditableJobFields', () => {
  it('drops fields outside JobSpec so edits cannot touch scheduler state', () => {
    const fields = userEditableJobFields({ name: 'n', schedule: { fireCount: 9 }, version: 7 });

    expect(fields).toEqual({ name: 'n' });
  });
});

describe('overlapSlotKey', () => {
  it('names the per-job execution and buffer slots', () => {
    const jobId = JobId.parse('0190a0f0-0000-7000-8000-000000000003');

    expect(overlapSlotKey(jobId, 'exec')).toBe(`${jobId}:exec`);
    expect(overlapSlotKey(jobId, 'buffer')).toBe(`${jobId}:buffer`);
  });
});

const pendingRun = newPendingRun({
  id: RunId.parse('0190a0f0-0000-7000-8000-000000000004'),
  job: {
    id: JobId.parse('0190a0f0-0000-7000-8000-000000000003'),
    name: 'nightly',
    version: 1,
    groupId: null,
  },
  sla: {},
  reason: 'scheduled',
  scheduledAt: at('00:00:00'),
  now: at('00:00:00'),
});

const finished = (
  status: FinishedRun['status'],
  result: Partial<TargetResult> | null,
): FinishedRun => {
  const { availableAt: _availableAt, ...base } = pendingRun;

  return {
    ...base,
    status,
    finishedAt: at('01:00:00'),
    result: result && { outcome: 'failure', durationMs: 1, ...result },
  };
};
const error = (code: string) => ({ code, message: 'm', retryable: true });

describe('failureKeyOf', () => {
  it('joins the error code and the status code of a failed or timed-out run', () => {
    expect(
      failureKeyOf(finished('failed', { error: error('http_assertion'), statusCode: 500 })),
    ).toBe('http_assertion:500');
    expect(failureKeyOf(finished('timed_out', { error: error('timeout') }))).toBe('timeout');
  });

  it('clips a long error code by code points and keeps the status code', () => {
    const code = `${'a'.repeat(199)}\u{1F4A5}${'b'.repeat(4_000)}`;
    const clipped = `${'a'.repeat(199)}\u{1F4A5}`;
    expect(failureKeyOf(finished('failed', { error: error(code) }))).toBe(clipped);
    expect(failureKeyOf(finished('failed', { error: error(code), statusCode: 500 }))).toBe(
      `${clipped}:500`,
    );
  });

  it('is unknown for a failure without a code, whatever its status code', () => {
    expect(failureKeyOf(finished('failed', null))).toBe(UNKNOWN_FAILURE);
    expect(failureKeyOf(finished('failed', { statusCode: 500 }))).toBe(UNKNOWN_FAILURE);
    expect(failureKeyOf(finished('failed', { error: error('') }))).toBe(UNKNOWN_FAILURE);
  });

  it('is null for a run that did not fail', () => {
    expect(failureKeyOf(pendingRun)).toBeNull();
    expect(failureKeyOf(finished('succeeded', { statusCode: 200 }))).toBeNull();
    expect(failureKeyOf(finished('cancelled', { error: error('cancelled') }))).toBeNull();
    expect(failureKeyOf(skipRun(pendingRun, { reason: 'r', now: at('01:00:00') }))).toBeNull();
  });
});

describe('failureGroup', () => {
  const latest = finished('failed', { error: error('http_assertion'), statusCode: 500 });

  it('describes the group by its latest run', () => {
    expect(failureGroup({ failureKey: 'http_assertion:500', count: 3, latest })).toEqual({
      jobId: latest.jobId,
      jobName: 'nightly',
      failureKey: 'http_assertion:500',
      errorCode: 'http_assertion',
      statusCode: 500,
      count: 3,
      latest,
    });
  });

  it('claims no error for the unknown group, whose runs can differ', () => {
    expect(failureGroup({ failureKey: UNKNOWN_FAILURE, count: 1, latest })).toMatchObject({
      errorCode: null,
      statusCode: null,
    });
  });
});
