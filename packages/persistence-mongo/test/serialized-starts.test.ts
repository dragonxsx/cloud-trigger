import { setTimeout as sleep } from 'node:timers/promises';

import { type TestPersistence, makeWorkflow, makeWorkflowRun } from '@cloud-trigger/testing';
import { ClientSession } from 'mongodb';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { startTestMongo } from '../src/testing.js';

let db: TestPersistence;

beforeAll(async () => {
  db = await startTestMongo({ dbName: 'serialized' });
}, 120_000);

afterAll(() => db.stop());
afterEach(() => vi.restoreAllMocks());

describe('serialized workflow starts', () => {
  it('makes a schedule wait for a start that is still being written', async () => {
    const { workflows, workflowRuns } = db.persistence;
    const from = new Date('2026-01-01T00:00:00Z');
    const due = makeWorkflow({ name: 'due', overlap: 'forbid' }, from);
    await workflows.insert(due);
    const begun = Promise.withResolvers<void>();
    const commit = vi.spyOn(ClientSession.prototype, 'commitTransaction');
    commit.mockImplementationOnce(async function (this: ClientSession) {
      commit.mockRestore();
      begun.resolve();
      await sleep(200);
      await this.commitTransaction();
    });
    const starting = workflowRuns.insert(makeWorkflowRun(due), { serialized: true });
    await begun.promise;
    const fired = workflows.fireSchedule({
      id: due.id,
      from,
      schedule: { nextFireAt: null, lastFiredAt: from, fireCount: 1 },
      run: makeWorkflowRun(due, { key: `wfsched:${due.id}:0` }),
    });
    expect((await starting).isOk()).toBe(true);
    expect(await fired).toBe('skipped');
  });
});
