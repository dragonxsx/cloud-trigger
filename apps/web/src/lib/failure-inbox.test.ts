import { JobId, RunId, WorkflowRunId } from '@cloud-trigger/core';
import { describe, expect, it } from 'vitest';

import type { RunDto } from './api';
import {
  EMPTY_SELECTION,
  type FailurePageDto,
  dismissedMessage,
  failureGroups,
  groupsWithNews,
  pickRuns,
  pickedIn,
  replayConsequence,
  replayedMessage,
  selectGroups,
  selectedRunCount,
  selectionInput,
  selectionStatus,
} from './failure-inbox';

const AS_OF = '2026-03-01T10:00:00.000Z';

const uuid = (suffix: string): string => `01960000-0000-7000-8000-${suffix.padStart(12, '0')}`;
const JOB_ID = JobId.parse(uuid('1'));
const TIMEOUTS = `${JOB_ID}:timeout`;
const RESETS = `${JOB_ID}:ECONNRESET`;

interface Extra {
  readonly finishedAt?: string;
  readonly event?: RunDto['event'];
  readonly workflow?: RunDto['workflow'];
}

const failedRun = (id: string, extra: Extra = {}): RunDto => ({
  id: RunId.parse(uuid(id)),
  jobId: JOB_ID,
  jobName: 'nightly',
  jobVersion: 1,
  reason: 'scheduled',
  scheduledAt: '2026-03-01T09:00:00.000Z',
  idempotencyKey: null,
  attempts: [],
  late: false,
  lateReasons: [],
  slaDeadline: null,
  slaMaxDurationMs: null,
  acknowledgedAt: null,
  parentRunId: null,
  parent: null,
  parentWorkflow: null,
  event: null,
  workflow: null,
  groupId: null,
  rateLimitKey: null,
  createdAt: '2026-03-01T09:00:00.000Z',
  updatedAt: '2026-03-01T09:00:00.000Z',
  status: 'failed',
  finishedAt: '2026-03-01T09:00:01.000Z',
  result: null,
  ...extra,
});

const item = (failureKey: string, count: number, latest: RunDto) => ({
  jobId: JOB_ID,
  jobName: 'nightly',
  failureKey,
  errorCode: failureKey,
  statusCode: null,
  count,
  latest,
});

const page = (...items: FailurePageDto['items']): FailurePageDto => ({
  items,
  nextCursor: null,
  total: items.length,
  asOf: AS_OF,
});

const [timeouts, resets] = [
  item('timeout', 40, failedRun('9')),
  item('ECONNRESET', 2, failedRun('8')),
];
const groups = failureGroups(page(timeouts, resets));

const coveredUntil = (finishedAt: string) =>
  failureGroups(page(item('timeout', 1, failedRun('1', { finishedAt }))))[0]?.finishedTo;

describe('failureGroups', () => {
  it('covers a group up to the time the server read the list', () => {
    expect(groups.map(({ key, finishedTo }) => [key, finishedTo])).toEqual([
      [TIMEOUTS, AS_OF],
      [RESETS, AS_OF],
    ]);
  });

  it('always covers the latest failure, even from a worker whose clock is ahead', () => {
    expect(coveredUntil(AS_OF)).toBe('2026-03-01T10:00:00.001Z');
    expect(coveredUntil('2026-03-01T10:00:30.000Z')).toBe('2026-03-01T10:00:30.001Z');
  });
});

describe('groupsWithNews', () => {
  it('counts new groups and groups with a newer failure', () => {
    const finishedAt = '2026-03-01T10:00:05.000Z';
    const live = failureGroups(
      page(
        item('timeout', 41, failedRun('10', { finishedAt })),
        resets,
        item('EPIPE', 1, failedRun('7', { finishedAt })),
      ),
    );

    expect(groupsWithNews(null, live)).toBe(0);
    expect(groupsWithNews(groups, groups)).toBe(0);
    expect(groupsWithNews(groups, live)).toBe(2);
  });

  it('ignores an older run that became the latest and an old group that moved onto the page', () => {
    const live = failureGroups(
      page(item('timeout', 39, failedRun('5')), item('EPIPE', 3, failedRun('4'))),
    );

    expect(groupsWithNews(groups, live)).toBe(0);
  });
});

describe('inbox selection', () => {
  const shown = [failedRun('a'), failedRun('b')];
  const picked = pickRuns(EMPTY_SELECTION, TIMEOUTS, shown, new Set([uuid('a'), uuid('b')]));

  it('adds up whole groups and single runs', () => {
    const both = selectGroups(picked, groups.slice(1), true);

    expect(selectedRunCount(both)).toBe(4);
    expect(selectionInput(both)).toEqual({
      ids: [uuid('a'), uuid('b')],
      groups: [{ jobId: JOB_ID, failureKey: 'ECONNRESET', finishedTo: AS_OF }],
    });
  });

  it('replaces the runs picked in a group when the whole group is selected', () => {
    const all = selectGroups(picked, groups, true);

    expect([...all.groups.keys()]).toEqual([TIMEOUTS, RESETS]);
    expect(all.runs.size).toBe(0);
    expect(selectGroups(all, groups.slice(0, 1), false).groups.size).toBe(1);
  });

  it('keeps picks from other pages of the group and from other groups', () => {
    const elsewhere = pickRuns(picked, RESETS, [failedRun('f')], new Set([uuid('f')]));
    const nextPage = pickRuns(
      elsewhere,
      TIMEOUTS,
      [failedRun('c')],
      new Set([uuid('a'), uuid('c')]),
    );

    expect([...nextPage.runs.keys()]).toEqual([uuid('a'), uuid('f'), uuid('c')]);
    expect(pickedIn(nextPage, TIMEOUTS)).toEqual(new Set([uuid('a'), uuid('c')]));
  });

  it('describes the selection and what is waiting', () => {
    expect(selectionStatus(EMPTY_SELECTION, 0)).toContain('Select whole groups');
    expect(selectionStatus(EMPTY_SELECTION, 1)).toBe('New failures in 1 group.');
    expect(selectionStatus(picked, 0)).toBe(
      '2 runs selected. New failures wait until you clear the selection.',
    );
    expect(selectionStatus(picked, 2)).toBe(
      '2 runs selected. New failures in 2 groups wait until you clear the selection.',
    );
    const many = Array.from({ length: 101 }, (_, index) => failedRun(String(index)));
    const tooMany = pickRuns(EMPTY_SELECTION, TIMEOUTS, many, new Set(many.map((run) => run.id)));
    expect(selectionStatus(tooMany, 0)).toContain('at most 100 single runs');
  });
});

describe('action messages', () => {
  it('says what is left over, and only suggests repeating a dismissal', () => {
    expect(dismissedMessage(1, 0)).toMatch(/^1 run dismissed\. History/);
    expect(dismissedMessage(1_000, 5)).toContain('Dismiss again');
    expect(replayedMessage(3, 0)).toBe('3 replays queued.');
    expect(replayedMessage(1_000, 5)).toContain('5 older runs not replayed');
    expect(replayedMessage(1_000, 5)).toContain('would repeat the newest ones');
  });

  it('names the original event only when there is one', () => {
    const event = {
      kind: 'webhook' as const,
      source: 'webhook',
      id: 'e1',
      body: '{}',
      headers: {},
      receivedAt: AS_OF,
    };

    expect(replayConsequence([failedRun('a')])).toBe(
      'A new run is queued with the job’s current settings. It calls the target again.',
    );
    expect(replayConsequence([failedRun('a', { event })])).toContain('and the original event.');
    expect(replayConsequence([failedRun('a', { event }), failedRun('b')])).toContain(
      'and any original event.',
    );
    expect(
      replayConsequence([
        failedRun('a', { workflow: { runId: WorkflowRunId.parse(uuid('1')), node: 'n' } }),
      ]),
    ).toContain('doesn’t resume its workflow');
  });
});
