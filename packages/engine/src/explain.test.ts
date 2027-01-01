import { type Job, JobSpec, WorkflowId, createJob, newJobId } from '@cloud-trigger/core';
import { describe, expect, it } from 'vitest';

import { explain } from './explain.js';

const at = (iso: string) => new Date(iso);
const baseJob = createJob({
  id: newJobId(),
  spec: JobSpec.parse({
    name: 'ping',
    trigger: { type: 'interval', config: { every: 5, unit: 'minutes' } },
    target: { type: 'http', config: { url: 'http://x' } },
  }),
  nextFireAt: at('2026-03-01T10:05:00Z'),
  now: at('2026-03-01T10:00:00Z'),
});

const firstLine = (job: Job, now = at('2026-03-01T10:03:00Z')) =>
  explain({ job, decisions: [], wouldFireAt: null, now }).narrative[0];

describe('explain', () => {
  it('says that a job waits for an upstream workflow', () => {
    const schedule = { ...baseJob.schedule, nextFireAt: null };
    const upstreamWorkflowIds = [WorkflowId.parse('0190a000-0000-7000-8000-000000000001')];
    expect(firstLine({ ...baseJob, schedule, upstreamWorkflowIds })).toMatch(/upstream workflow/);
  });

  it('narrates an auto-paused job with its would-be next fire', () => {
    const job = {
      ...baseJob,
      pausedReason: 'Auto-paused after 5 consecutive failures',
      schedule: { ...baseJob.schedule, consecutiveFailures: 5 },
    };
    const result = explain({
      job,
      wouldFireAt: at('2026-03-01T10:05:20Z'),
      now: at('2026-03-01T10:03:00Z'),
      decisions: [
        {
          jobId: job.id,
          runId: null,
          at: at('2026-03-01T10:02:00Z'),
          fireTime: at('2026-03-01T10:00:00Z'),
          decision: 'paused',
          detail: job.pausedReason,
        },
      ],
    });
    expect(result.narrative[0]).toBe(
      'Paused since 2026-03-01 10:02:00 UTC: Auto-paused after 5 consecutive failures. Resume it to schedule runs again. Its next fire would be 2026-03-01 10:05:20 UTC.',
    );
    expect(result.narrative[1]).toBe('The last 5 runs failed in a row.');
  });

  it('explains an overlap skip on an otherwise healthy job', () => {
    const result = explain({
      job: baseJob,
      wouldFireAt: null,
      now: at('2026-03-01T10:03:00Z'),
      decisions: [
        {
          jobId: baseJob.id,
          runId: null,
          at: at('2026-03-01T10:00:01Z'),
          fireTime: at('2026-03-01T10:00:00Z'),
          decision: 'overlap_skipped',
          detail: 'overlap: forbid (previous run still active)',
        },
      ],
    });
    expect(result.narrative).toEqual([
      'Scheduled; the next run is due at 2026-03-01 10:05:00 UTC.',
      'At 2026-03-01 10:00:01 UTC the run scheduled for 2026-03-01 10:00:00 UTC was skipped because the previous run was still active (overlap: forbid (previous run still active)).',
    ]);
    expect(result.nextFireAt).toEqual(at('2026-03-01T10:05:00Z'));
  });

  it('says an overdue run was due and should start shortly', () => {
    const due = at('2026-03-01T10:05:40Z');
    const job = { ...baseJob, schedule: { ...baseJob.schedule, nextFireAt: due } };
    const overdue =
      'Scheduled; the next run was due at 2026-03-01 10:05:40 UTC and should start shortly.';
    expect(firstLine(job, at('2026-03-01T10:05:39Z'))).toBe(
      'Scheduled; the next run is due at 2026-03-01 10:05:40 UTC.',
    );
    expect(firstLine(job, due)).toBe(overdue);
    expect(firstLine(job, at('2026-03-01T10:06:00Z'))).toBe(overdue);
  });

  const unscheduled: Job = { ...baseJob, schedule: { ...baseJob.schedule, nextFireAt: null } };
  const manual = { ...baseJob.trigger, type: 'manual', config: {} };

  it.each<[string, Partial<Job>, string]>([
    [
      'chained',
      { upstreamJobIds: [newJobId()] },
      'Runs only when its upstream job finishes; it has no schedule of its own.',
    ],
    [
      'workflow step',
      { trigger: manual, workflowId: WorkflowId.parse('01890a5d-ac96-774b-bcce-b302099a8057') },
      'Runs only as a step of its workflow; it has no schedule of its own.',
    ],
    [
      'webhook',
      { trigger: { ...manual, type: 'webhook' } },
      'Runs when an event arrives; it has no schedule of its own.',
    ],
    [
      'event source',
      { trigger: { ...manual, type: 'sqs' }, eventSource: 'sqs' },
      'Runs when an event arrives; it has no schedule of its own.',
    ],
    [
      'manual',
      { trigger: manual },
      'Runs only when it is started on request; it has no schedule of its own.',
    ],
    ['finished', {}, 'Its schedule has no further fire times, so it will not run again.'],
  ])('describes a %s job without a next fire time', (_kind, fields, expected) => {
    expect(firstLine({ ...unscheduled, ...fields })).toBe(expected);
  });
});
