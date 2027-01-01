import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

import { type Job, newPendingRun, newRunId } from '@cloud-trigger/core';
import { expect, it } from 'vitest';

import { useHarness } from './harness.js';

const BACKLOG = 1_000;
const NANOSECONDS_PER_MS = 1e6;
const MAX_STALL_MS = 2_000;
const DEADLINE_MS = 40_000;

const h = useHarness('waiting');
const clock = { now: () => new Date() };

const insertRun = async (job: Job, reason: 'replay' | 'manual') => {
  const now = clock.now();
  const run = newPendingRun({ id: newRunId(), job, reason, scheduledAt: now, sla: {}, now });
  (await h.db.runs.insert(run))._unsafeUnwrap();

  return run.id;
};

const succeeded = (job: Job) => h.db.runs.countByStatus(job.id, ['succeeded']);

it('keeps the process and other jobs responsive while a long line of replays waits', async () => {
  h.route('/blocked', () => ({ status: 200, delayMs: 2_000 }));
  const blocked = await h.createJob('/blocked');
  const other = await h.createJob('/other');
  for (let i = 0; i < BACKLOG; i++) {
    await insertRun(blocked, 'replay');
  }
  const worker = h.worker({ concurrency: 10 }, { clock });
  const delay = monitorEventLoopDelay({ resolution: 10 });
  delay.enable();
  worker.start();
  await sleep(2_000);
  await insertRun(other, 'manual');
  const deadline = Date.now() + DEADLINE_MS;
  while (
    Date.now() < deadline &&
    ((await succeeded(other)) < 1 || (await succeeded(blocked)) < 2)
  ) {
    await sleep(100);
  }
  delay.disable();
  await worker.stop();

  expect(await succeeded(other)).toBe(1);
  expect(await succeeded(blocked)).toBeGreaterThanOrEqual(2);
  expect(delay.max / NANOSECONDS_PER_MS).toBeLessThan(MAX_STALL_MS);
}, 90_000);
