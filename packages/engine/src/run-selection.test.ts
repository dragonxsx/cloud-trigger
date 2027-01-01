import { type Run, newJobId, newRunId } from '@cloud-trigger/core';
import { at, makeFinishedRun, makeJob } from '@cloud-trigger/testing';
import { describe, expect, it } from 'vitest';

import { MAX_BULK_RUNS, distinctGroups, selectRuns } from './run-selection.js';

const job = makeJob();
const failures = (count: number): Run[] =>
  Array.from({ length: count }, () => makeFinishedRun(job, { finishedAt: at(1), code: 'x' }));

const repositoryOf = (stored: readonly Run[]) => {
  const newestFirst = stored.toReversed();

  return {
    list: (query: { limit: number; cursor?: string | undefined }) => {
      const start =
        query.cursor === undefined
          ? 0
          : newestFirst.findIndex((run) => run.id === query.cursor) + 1;
      const items = newestFirst.slice(start, start + query.limit);
      const hasMore = start + query.limit < newestFirst.length;

      return Promise.resolve({
        items,
        nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null,
        total: newestFirst.length,
      });
    },
  };
};
const group = { jobId: job.id, failureKey: 'x', finishedTo: at(5) };

describe('selectRuns', () => {
  it('keeps given ids once and in order', async () => {
    const [a, b] = [newRunId(), newRunId()];

    expect(await selectRuns(repositoryOf([]), { ids: [b, a, b] })).toEqual({
      ids: [b, a],
      remaining: 0,
    });
  });

  it('adds every run of a group, counting a run that was also given by id once', async () => {
    const stored = failures(250);
    const picked = stored.slice(0, 2).map((run) => run.id);
    const selected = await selectRuns(repositoryOf(stored), { ids: picked, groups: [group] });

    expect(selected.remaining).toBe(0);
    expect(selected.ids.slice(0, 3)).toEqual([...picked, stored.at(-1)?.id]);
    expect(selected.ids.toSorted()).toEqual(stored.map((run) => run.id));
  });

  it('stops at the limit and reports what is left over all groups', async () => {
    const stored = failures(700);
    const selected = await selectRuns(repositoryOf(stored), {
      ids: [newRunId()],
      groups: [group],
    });
    expect(selected).toMatchObject({ remaining: 0 });

    const more = await selectRuns(repositoryOf([...stored, ...failures(701)]), {
      ids: [newRunId()],
      groups: [group, { ...group, finishedTo: at(9) }],
    });
    expect(more.ids).toHaveLength(MAX_BULK_RUNS);
    expect(more.remaining).toBe(402);
  });
});

describe('distinctGroups', () => {
  it('merges repeated groups, keeping the later end', () => {
    const other = { ...group, jobId: newJobId() };
    const later = { ...group, finishedTo: at(9) };

    expect(distinctGroups([group, other, later, group])).toEqual([later, other]);
  });
});
