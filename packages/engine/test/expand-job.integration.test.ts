import { type Job, type Workflow, WorkflowSpec } from '@cloud-trigger/core';
import { describe, expect, it, vi } from 'vitest';

import { JobTransfer } from '../src/index.js';
import { useHarness } from './harness.js';

const h = useHarness('expand');

const second = (path = '/second') => ({
  key: 'step-2',
  kind: 'inline',
  job: { target: { type: 'http', config: { method: 'POST', url: `${h.base()}${path}` } } },
});

const specFor = (job: Job, extra: Record<string, unknown> = {}) => ({
  name: job.name,
  schedule: job.trigger.type === 'manual' ? null : job.trigger,
  overlap: 'forbid',
  nodes: [{ key: 'first', kind: 'inline', job }, second()],
  edges: [{ from: 'first', to: 'step-2' }],
  ...extra,
});

const expand = (job: Job, extra: Record<string, unknown> = {}) =>
  h.workflows().createFromJob({
    jobId: job.id,
    expectedVersion: job.version,
    step: 'first',
    workflow: specFor(job, extra),
  });

const reload = async (job: Job): Promise<Job> => {
  const found = await h.db.jobs.get(job.id);
  if (!found) {
    throw new Error(`job ${job.id} is gone`);
  }

  return found;
};

const runsOf = async (job: Job) => (await h.db.runs.list({ limit: 50, jobId: job.id })).items;
const workflowRuns = async (workflow: Workflow) =>
  (await h.db.workflowRuns.list({ limit: 50, workflowId: workflow.id })).items;

describe('expanding a job into a workflow', () => {
  it('moves the job and its schedule, so only the workflow fires', async () => {
    const created = await h.createJob('/first', {
      policy: { timeoutMs: 5_000 },
      notifications: [
        { on: ['failure'], notifier: { type: 'webhook', config: { url: `${h.base()}/hook` } } },
      ],
    });
    h.advance(60_000);
    await h.scheduler().tick();
    await h.settle(h.worker());
    const job = await reload(created);
    expect(job.schedule.fireCount).toBe(1);

    const workflow = (await expand(job))._unsafeUnwrap();
    expect(workflow).toMatchObject({
      enabled: true,
      expandedFrom: job.id,
      inlineJobIds: { first: job.id },
      nextFireAt: job.schedule.nextFireAt,
      fireCount: 1,
    });
    expect(await reload(job)).toMatchObject({
      workflowId: workflow.id,
      trigger: { type: 'manual' },
      target: job.target,
      policy: job.policy,
      notifications: job.notifications,
      schedule: { nextFireAt: null },
    });
    expect(await runsOf(job)).toHaveLength(1);

    h.advance(60_000);
    await h.scheduler().tick();
    await h.workflowMonitor().tick();
    await h.settle(h.worker());
    await h.settle(h.worker());
    expect((await runsOf(job)).map((run) => run.reason)).toEqual(['workflow', 'scheduled']);
    expect((await workflowRuns(workflow)).map((run) => run.status)).toEqual(['succeeded']);
    expect(h.requests.map((request) => request.path)).toEqual(['/first', '/first', '/second']);
  });

  it('fires an occurrence that was already due at its original time', async () => {
    const job = await h.createJob('/first');
    h.advance(61_000);
    const workflow = (await expand(job))._unsafeUnwrap();
    expect(workflow.nextFireAt).toEqual(job.schedule.nextFireAt);
    await h.workflowMonitor().tick();
    expect(await workflowRuns(workflow)).toMatchObject([
      { idempotencyKey: `wfsched:${workflow.id}:${job.schedule.nextFireAt?.toISOString()}` },
    ]);
  });

  it('keeps hashed cron times and never re-arms a spent schedule', async () => {
    const hashed = await h.createJob('/first', {
      trigger: { type: 'cron', config: { expression: 'H H * * *', timezone: 'UTC' } },
    });
    const daily = (await expand(hashed))._unsafeUnwrap();
    h.setNow(hashed.schedule.nextFireAt ?? h.now());
    await h.workflowMonitor().tick();
    const next = (await h.db.workflows.get(daily.id))?.nextFireAt;
    expect(next?.getTime()).toBe((hashed.schedule.nextFireAt?.getTime() ?? 0) + 86_400_000);

    const once = await h.createJob('/first', {
      trigger: { type: 'once', config: { at: new Date(h.now().getTime() + 1_000).toISOString() } },
    });
    h.advance(1_000);
    await h.scheduler().tick();
    const spent = await reload(once);
    expect(spent.schedule).toMatchObject({ nextFireAt: null, fireCount: 1 });
    expect((await expand(spent))._unsafeUnwrap().nextFireAt).toBeNull();
  });

  it('skips a scheduled start while an earlier run is active, if overlap is forbidden', async () => {
    const workflow = (await expand(await h.createJob('/first')))._unsafeUnwrap();
    h.advance(60_000);
    await h.workflowMonitor().tick();
    h.advance(60_000);
    await h.workflowMonitor().tick();
    expect(await workflowRuns(workflow)).toHaveLength(1);
    expect(await h.db.workflows.get(workflow.id)).toMatchObject({ fireCount: 2 });
  });

  it('turns a paused job into a disabled workflow with no leftover pause or deadline', async () => {
    const created = await h.createJob('/first', {
      policy: { sla: { maxSinceLastSuccessMs: 1_000 } },
    });
    await h.service().pause(created.id);
    const workflow = (await expand(await reload(created), { enabled: false }))._unsafeUnwrap();
    expect(workflow).toMatchObject({ enabled: false, nextFireAt: null });
    expect(await reload(created)).toMatchObject({
      pausedReason: null,
      schedule: { successDeadline: null },
    });
    const { id, version } = workflow;
    const enabled = await h
      .workflows()
      .update(id, { ...WorkflowSpec.parse(workflow), enabled: true }, version);
    expect(enabled._unsafeUnwrap().nextFireAt).toEqual(new Date(h.now().getTime() + 60_000));
  });

  it('refuses stale and owned jobs, bad steps and redacted secrets', async () => {
    const job = await h.createJob('/first');
    const code = async (attempt: ReturnType<typeof expand>) =>
      (await attempt)._unsafeUnwrapErr().code;
    expect(await code(expand({ ...job, version: 7 }))).toBe('version_conflict');
    expect(await code(expand(job, { nodes: [second()], edges: [] }))).toBe('invalid_config');
    const redacted = {
      ...second(),
      job: {
        target: {
          type: 'http',
          config: { url: h.base(), secretHeaders: { authorization: '***' } },
        },
      },
    };
    const leftover = await expand(job, {
      nodes: [{ key: 'first', kind: 'inline', job }, redacted],
    });
    expect(leftover._unsafeUnwrapErr()).toMatchObject({
      issues: [{ path: 'nodes.1.job.target.config' }],
    });
    expect((await h.db.workflows.list({ limit: 10 })).items).toEqual([]);
    expect(await reload(job)).toEqual(job);

    const workflow = (await expand(job))._unsafeUnwrap();
    expect(await code(expand(await reload(job)))).toBe('conflict');
    expect(workflow.version).toBeGreaterThan(0);
  });

  it('accepts *** where the schema has no secret, such as a payload', async () => {
    const job = await h.createJob('/first');
    const stars = {
      ...second(),
      job: { ...second().job, input: { type: 'static', config: { format: 'text', value: '***' } } },
    };
    const expanded = await expand(job, { nodes: [{ key: 'first', kind: 'inline', job }, stars] });
    expect(expanded.isOk()).toBe(true);
  });

  it('refuses to adopt a job that fired since it was read', async () => {
    const job = await h.createJob('/first');
    h.advance(60_000);
    await h.scheduler().tick();
    vi.spyOn(h.db.jobs, 'get').mockResolvedValueOnce(job);
    expect((await expand(job))._unsafeUnwrapErr().code).toBe('version_conflict');
    expect((await h.db.workflows.list({ limit: 10 })).items).toEqual([]);
    expect(await reload(job)).toMatchObject({ workflowId: null, schedule: { fireCount: 1 } });
    expect((await h.db.jobs.list({ limit: 10 })).items).toHaveLength(1);
  });

  it('puts everything back when the last write fails', async () => {
    const job = await h.createJob('/first');
    vi.spyOn(h.db.workflows, 'update').mockRejectedValueOnce(new Error('database went away'));
    await expect(expand(job)).rejects.toThrow('database went away');
    const restored = await reload(job);
    expect({ ...restored, version: 0, updatedAt: null }).toEqual({
      ...job,
      version: 0,
      updatedAt: null,
    });
    expect((await h.db.workflows.list({ limit: 10 })).items).toEqual([]);
    expect((await h.db.jobs.list({ limit: 10 })).items).toHaveLength(1);
  });

  it('refuses a YAML import that would recreate the job, even under a new workflow name', async () => {
    const job = await h.createJob('/first');
    const follower = await h.createJob('/after', {
      trigger: { type: 'after_job', config: { jobId: job.id } },
    });
    const transfer = new JobTransfer({ ...h.db, registry: h.registry, service: h.service() });
    const load = (docs: readonly unknown[]) =>
      transfer.import(docs, { mode: 'upsert', dryRun: false, restore: (next) => next });
    const before = await transfer.export({}, (found) => found);
    (await expand(job, { name: 'A new name' }))._unsafeUnwrap();
    expect((await load(before)).issues).toMatchObject([{ path: 'name', name: job.name }]);

    const after = await transfer.export({}, (found) => found);
    expect(after).toMatchObject([{ name: follower.name, upstream: { jobId: job.name } }]);
    expect(await load(after)).toMatchObject({ issues: [], unchanged: [follower.name] });
    expect(await load(before.filter((doc) => doc.name !== job.name))).toMatchObject({
      issues: [],
      unchanged: [follower.name],
    });
  });

  it('deletes the moved job together with its workflow', async () => {
    const job = await h.createJob('/first');
    const workflow = (await expand(job))._unsafeUnwrap();
    expect(await h.workflows().delete(workflow.id)).toBe(true);
    expect(await h.db.jobs.get(job.id)).toBeUndefined();
  });
});
