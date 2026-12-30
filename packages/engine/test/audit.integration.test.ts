import {
  type AuditDraft,
  type AuditLog,
  ENGINE_ORIGIN,
  type EngineSignal,
  type Job,
  JobSpec,
  SYSTEM_ACTOR,
  silentLogger,
} from '@cloud-trigger/core';
import { describe, expect, it } from 'vitest';

import {
  AuditRecorder,
  type JobChange,
  JobTransfer,
  Reaper,
  Scheduler,
  WorkflowMonitor,
} from '../src/index.js';
import { useHarness } from './harness.js';

const h = useHarness('engine_audit');

const recorder = (log: AuditLog = h.db.auditLog, signals: EngineSignal[] = []) =>
  new AuditRecorder({
    log,
    clock: h.clock,
    logger: silentLogger,
    metrics: { record: (signal) => signals.push(signal) },
  });
const entries = async () => (await h.db.auditLog.list({ limit: 50 })).items;
const keep = (next: JobSpec): JobSpec => next;
const draft: AuditDraft = {
  actor: SYSTEM_ACTOR,
  action: 'job.pause',
  resource: { type: 'job', id: 'job-1', name: 'x'.repeat(500) },
  outcome: { status: 'failed', code: 'X', message: 'm'.repeat(900), paths: [] },
  changes: [],
  changesTruncated: false,
  details: { ids: 'i'.repeat(20_000) },
  origin: ENGINE_ORIGIN,
};

const monitor = () =>
  new WorkflowMonitor(
    {
      ...h.db,
      registry: h.registry,
      clock: h.clock,
      logger: silentLogger,
      runtime: h.workflowRuntime(),
      audit: recorder(),
    },
    { intervalMs: 1_000, batchSize: 50 },
  );

const startGates = async () => {
  const workflow = (
    await h.workflows().create({
      name: 'gates',
      nodes: [
        { key: 'legal', kind: 'approval', timeoutMs: 5_000 },
        { key: 'finance', kind: 'approval', timeoutMs: 5_000 },
        { key: 'later', kind: 'approval', timeoutMs: 60_000 },
      ],
    })
  )._unsafeUnwrap();

  return (await h.workflows().start(workflow.id))._unsafeUnwrap();
};

const transfer = () => new JobTransfer({ ...h.db, registry: h.registry, service: h.service() });

const doc = (name: string, path = '/ok') => ({
  name,
  trigger: { type: 'interval', config: { every: 1, unit: 'minutes' } },
  target: { type: 'http', config: { method: 'GET', url: `${h.base()}${path}` } },
});

const names = (changes: readonly JobChange[]) =>
  changes.map(({ before, after }) => [before?.name, after?.name]);

describe('AuditRecorder', () => {
  it('stamps entries and bounds free text', async () => {
    await recorder().record(draft);
    const [entry] = await entries();
    expect(entry?.at).toEqual(h.now());
    expect(entry?.resource.name).toHaveLength(200);
    expect(entry?.outcome).toMatchObject({ code: 'X' });
    expect(entry?.details).toMatchObject({ truncated: true });
    expect(String(entry?.details['ids'])).toHaveLength(2_000);
  });

  it('keeps an entry whose text the database could not store as is', async () => {
    const lone = '🚀'.slice(0, 1);
    await recorder().record({
      ...draft,
      resource: { type: 'job', id: `a\u0000b${lone}`, name: `${'x'.repeat(198)}🚀🚀` },
      changes: [{ path: `p\u0000${lone}`, after: { [`k\u0000`]: `v${lone}` } }],
      details: { config: { url: 'http://kept', junk: 'j'.repeat(20_000) } },
    });
    const [entry] = await entries();
    expect(entry?.resource.id).toBe('a\uFFFDb\uFFFD');
    expect(entry?.changes).toEqual([{ path: 'p\uFFFD\uFFFD', after: { 'k\uFFFD': 'v\uFFFD' } }]);
    expect(entry?.details).toMatchObject({ config: { url: 'http://kept' }, truncated: true });
  });

  it('counts a failed write instead of throwing', async () => {
    const signals: EngineSignal[] = [];
    const broken: AuditLog = {
      record: () => Promise.reject(new Error('disk full')),
      list: (query) => h.db.auditLog.list(query),
    };
    await recorder(broken, signals).record(draft, draft);
    expect(signals).toEqual([{ kind: 'audit_write_failed', count: 2 }]);
  });
});

describe('automatic pauses', () => {
  it('records one entry when overlapping failures pause a job', async () => {
    const job = await h.createJob('/fail', {
      policy: { overlap: 'allow', pauseAfterConsecutiveFailures: 1 },
    });
    await h.service().runNow(job.id);
    await h.service().runNow(job.id);
    await h.settle(h.worker({}, { audit: recorder() }));
    expect((await entries())[0]?.details).toMatchObject({ cause: 'consecutive_failures' });

    expect(await entries()).toEqual([
      expect.objectContaining({
        actor: SYSTEM_ACTOR,
        action: 'job.auto_pause',
        resource: { type: 'job', id: job.id, name: job.name },
        changes: [
          {
            path: 'pausedReason',
            before: null,
            after: 'Auto-paused after 1 consecutive failures',
          },
        ],
      }),
    ]);
  });

  it('does not blame the system for a pause someone made while a run was failing', async () => {
    const job = await h.createJob('/fail', { policy: { pauseAfterConsecutiveFailures: 1 } });
    h.route('/fail', () => ({ status: 503, delayMs: 300 }));
    await h.service().runNow(job.id);
    const worker = h.worker({}, { audit: recorder() });
    await worker.tick();
    await h.service().pause(job.id);
    await worker.stop();

    expect((await h.db.jobs.get(job.id))?.pausedReason).toBe('Paused by user');
    expect(await entries()).toEqual([]);
  });

  it('records a pause caused by an expired lease', async () => {
    const job = await h.createJob('/ok', {
      policy: { pauseAfterConsecutiveFailures: 1, retry: { maxAttempts: 1 } },
    });
    await h.service().runNow(job.id);
    await h.db.queue.claimNext({ workerId: 'dead', now: h.now(), leaseMs: 1_000 });
    h.advance(5_000);
    await new Reaper(
      {
        ...h.db,
        clock: h.clock,
        logger: silentLogger,
        listeners: h.listeners(),
        audit: recorder(),
      },
      { intervalMs: 1_000, batchSize: 10 },
    ).tick();

    expect((await entries()).map((entry) => entry.action)).toEqual(['job.auto_pause']);
  });

  it('records a pause for a configuration that no longer binds', async () => {
    const job = await h.createJob('/ok');
    await h.db.jobs.update(
      job.id,
      { spec: { ...job, target: { type: 'removed', config: {} } }, updatedAt: h.now() },
      job.version,
    );
    h.setNow(job.schedule.nextFireAt ?? h.now());
    await new Scheduler(
      {
        ...h.db,
        registry: h.registry,
        clock: h.clock,
        logger: silentLogger,
        audit: recorder(),
      },
      { ownerId: 's1', intervalMs: 1_000, claimLeaseMs: 30_000, batchSize: 50 },
    ).tick();

    expect(await entries()).toEqual([
      expect.objectContaining({
        action: 'job.auto_pause',
        details: { cause: 'invalid_configuration', paths: ['target.type'] },
      }),
    ]);
  });
});

describe('approval timeouts', () => {
  it('writes one entry per run, naming the gates that timed out, whoever ticks first', async () => {
    const run = await startGates();
    h.advance(6_000);
    await Promise.all([monitor().tick(), monitor().tick()]);

    expect(await entries()).toEqual([
      expect.objectContaining({
        actor: SYSTEM_ACTOR,
        action: 'workflow_run.approval_timeout',
        resource: { type: 'workflow_run', id: run.id, name: 'gates' },
        details: { workflowId: run.workflowId, nodes: ['legal', 'finance'] },
      }),
    ]);
  });
});

describe('applied changes', () => {
  it('lists the jobs an import wrote, with their previous state', async () => {
    const kept = await h.createJob('/kept');
    const dropped = await h.createJob('/dropped');
    const applied: JobChange[] = [];
    await transfer().import([doc(kept.name, '/moved'), doc('new')], {
      mode: 'replace',
      dryRun: false,
      restore: keep,
      applied,
    });
    expect(names(applied)).toEqual([
      [kept.name, kept.name],
      [undefined, 'new'],
      [dropped.name, undefined],
    ]);
  });

  it('lists nothing for a rolled-back import, and what stayed where writes cannot roll back', async () => {
    const applied: JobChange[] = [];
    const failing = h.service();
    const create = failing.create.bind(failing);
    failing.create = (spec) =>
      JobSpec.parse(spec).name === 'second'
        ? Promise.reject(new Error('connection lost'))
        : create(spec);
    await expect(
      new JobTransfer({ ...h.db, registry: h.registry, service: failing }).import(
        [doc('first'), doc('second')],
        { mode: 'upsert', dryRun: false, restore: keep, applied },
      ),
    ).rejects.toThrow('connection lost');

    const stored: readonly Job[] = await h.db.jobs.findByName('first');
    expect(applied.map(({ after }) => after?.id)).toEqual(stored.map((job) => job.id));
    expect(applied).toHaveLength(h.db.unitOfWork.atomic ? 0 : 1);
  });
});
