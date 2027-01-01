import {
  type Job,
  type JobId,
  type Workflow,
  WorkflowSpec,
  newWorkflowId,
} from '@cloud-trigger/core';
import { describe, expect, it, vi } from 'vitest';

import { JobService } from '../src/index.js';
import { useHarness } from './harness.js';

const h = useHarness('holds');

const ref = (key: string, jobId: JobId, ownTrigger?: 'keep' | 'hold') => ({
  key,
  kind: 'job',
  jobId,
  ...(ownTrigger && { ownTrigger }),
});
const create = async (nodes: unknown[], extra: Record<string, unknown> = {}) =>
  (await h.workflows().create({ name: 'uses jobs', nodes, ...extra }))._unsafeUnwrap();
const save = (workflow: Workflow, change: Record<string, unknown>) =>
  h
    .workflows()
    .update(workflow.id, { ...WorkflowSpec.parse(workflow), ...change }, workflow.version);
const reload = async (job: Pick<Job, 'id'>) => {
  const found = await h.db.jobs.get(job.id);
  if (!found) {
    throw new Error('job is gone');
  }

  return found;
};
const reasons = async (job: Pick<Job, 'id'>) =>
  (await h.db.runs.list({ limit: 20, jobId: job.id })).items.map((run) => run.reason);
const inMinutes = (minutes: number) => new Date(h.now().getTime() + minutes * 60_000);

describe("holding a step's own trigger", () => {
  it('stops the job firing by itself and restores its schedule once released', async () => {
    const job = await h.createJob('/held');
    const workflow = await create([ref('a', job.id, 'hold')]);
    expect(await reload(job)).toMatchObject({
      heldBy: [workflow.id],
      trigger: job.trigger,
      schedule: { nextFireAt: null },
    });
    h.advance(120_000);
    await h.scheduler().tick();
    expect(await reasons(job)).toEqual([]);

    (await h.workflows().start(workflow.id))._unsafeUnwrap();
    await h.settle(h.worker());
    expect(await reasons(job)).toEqual(['workflow']);

    const other = await h.createJob('/other');
    const changed = (await save(workflow, { nodes: [ref('a', other.id, 'hold')] }))._unsafeUnwrap();
    expect(await reload(job)).toMatchObject({
      heldBy: [],
      schedule: { nextFireAt: inMinutes(1) },
    });
    expect((await reload(other)).heldBy).toEqual([workflow.id]);
    expect(await h.workflows().delete(changed.id)).toBe(true);
    expect((await reload(other)).heldBy).toEqual([]);
  });

  it('keeps the schedule by default, and while any other workflow holds the job', async () => {
    const job = await h.createJob('/kept');
    const keeps = await create([ref('a', job.id)]);
    expect(await reload(job)).toMatchObject({ heldBy: [], schedule: job.schedule });
    const first = await create([ref('a', job.id, 'hold'), ref('again', job.id, 'hold')]);
    const second = await create([ref('a', job.id, 'hold')]);
    expect((await reload(job)).heldBy).toEqual([first.id, second.id]);
    await h.workflows().delete(first.id);
    await h.workflows().delete(keeps.id);
    expect(await reload(job)).toMatchObject({
      heldBy: [second.id],
      schedule: { nextFireAt: null },
    });
  });

  it('survives edits and resume, and is explained', async () => {
    const job = await h.createJob('/held');
    await create([ref('a', job.id, 'hold')]);
    const held = await reload(job);
    const spec = { ...held, trigger: { type: 'interval', config: { every: 5, unit: 'minutes' } } };
    (await h.service().update(job.id, spec, held.version))._unsafeUnwrap();
    await h.service().pause(job.id);
    await h.service().resume(job.id);
    expect(await reload(job)).toMatchObject({ schedule: { nextFireAt: null } });
    const upcoming = await h.service().upcoming({ from: h.now(), until: inMinutes(60), cap: 10 });
    expect(upcoming).toEqual([]);
    const explained = (await h.service().explain(job.id))._unsafeUnwrap();
    expect(explained.narrative[0]).toMatch(/step of a workflow/);
    const expansion = await h.workflows().createFromJob({
      jobId: job.id,
      expectedVersion: (await reload(job)).version,
      step: 'a',
      workflow: {},
    });
    expect(expansion._unsafeUnwrapErr().code).toBe('conflict');
  });

  it('gives the job back when saving the workflow fails', async () => {
    const job = await h.createJob('/held');
    const bad = { key: 'b', kind: 'inline', job: { target: { type: 'http', config: {} } } };
    const workflow = await create([{ key: 'a', kind: 'approval' }]);
    expect((await save(workflow, { nodes: [ref('a', job.id, 'hold'), bad] })).isErr()).toBe(true);
    expect(await reload(job)).toMatchObject({
      heldBy: [],
      schedule: { nextFireAt: job.schedule.nextFireAt },
    });
  });

  it('keeps the hold when the save that lost a race added the same job', async () => {
    const job = await h.createJob('/held');
    const workflow = await create([{ key: 'a', kind: 'approval' }]);
    const change = { nodes: [ref('a', job.id, 'hold')] };
    (await save(workflow, change))._unsafeUnwrap();
    vi.spyOn(h.db.workflows, 'get').mockResolvedValueOnce(workflow);
    expect((await save(workflow, change))._unsafeUnwrapErr().code).toBe('version_conflict');
    expect((await reload(job)).heldBy).toEqual([workflow.id]);
  });

  it('puts a hold back when another save adds the job while it is being released', async () => {
    const job = await h.createJob('/held');
    const workflow = await create([ref('a', job.id, 'hold')]);
    const jobs = h.service();
    const release = jobs.release.bind(jobs);
    const saved = (
      await save(workflow, { nodes: [{ key: 'a', kind: 'approval' }] })
    )._unsafeUnwrap();
    await jobs.hold(job.id, workflow.id);
    const spy = vi
      .spyOn(JobService.prototype, 'release')
      .mockImplementationOnce(async (id, holder) => {
        const current = await h.db.workflows.get(workflow.id);
        await h.db.workflows.update(
          workflow.id,
          {
            spec: WorkflowSpec.parse({ ...saved, nodes: [ref('a', job.id, 'hold')] }),
            inlineJobIds: {},
            updatedAt: h.now(),
          },
          current?.version ?? 1,
        );

        return release(id, holder);
      });
    h.advance(61_000);
    await h.workflowMonitor().tick();
    spy.mockRestore();
    expect((await reload(job)).heldBy).toEqual([workflow.id]);
  });

  it('releases holds of workflows that are gone, once they have settled', async () => {
    const job = await h.createJob('/held');
    (await h.service().hold(job.id, newWorkflowId()))._unsafeUnwrap();
    await h.workflowMonitor().tick();
    expect((await reload(job)).heldBy).toHaveLength(1);
    h.advance(61_000);
    await h.workflowMonitor().tick();
    expect((await reload(job)).heldBy).toEqual([]);
  });

  it('retries a hold that lost a race with an edit', async () => {
    const job = await h.createJob('/held');
    vi.spyOn(h.db.jobs, 'get').mockResolvedValueOnce({ ...job, version: job.version + 5 });
    expect((await h.service().hold(job.id, newWorkflowId()))._unsafeUnwrap()).toBe(true);
  });
});

const after = (path: string, parent: Job) =>
  h.createJob(path, {
    trigger: { type: 'after_job', config: { jobId: parent.id, on: ['any'] } },
  });
const drain = async () => {
  for (let round = 0; round < 4; round++) {
    await h.settle(h.worker());
  }
};

describe('after_job followers of a workflow step', () => {
  it('start only through the graph when the step is a shared job', async () => {
    const job = await h.createJob('/shared');
    const inside = await after('/inside', job);
    const outside = await after('/outside', job);
    const workflow = await create([ref('a', job.id), ref('b', inside.id)], {
      edges: [{ from: 'a', to: 'b' }],
    });
    (await h.workflows().start(workflow.id))._unsafeUnwrap();
    await drain();
    expect(await reasons(inside)).toEqual(['workflow']);
    expect(await reasons(outside)).toEqual([]);

    (await h.service().runNow(job.id))._unsafeUnwrap();
    await drain();
    expect(await reasons(inside)).toEqual(['chained', 'workflow']);
    expect(await reasons(outside)).toEqual(['chained']);
  });

  it('still start outside the graph when the job lives only in the workflow', async () => {
    const job = await h.createJob('/expanded');
    const inside = await after('/inside', job);
    const outside = await after('/outside', job);
    const workflow = (
      await h.workflows().createFromJob({
        jobId: job.id,
        expectedVersion: job.version,
        step: 'first',
        workflow: {
          name: job.name,
          nodes: [{ key: 'first', kind: 'inline', job }, ref('b', inside.id)],
          edges: [{ from: 'first', to: 'b' }],
        },
      })
    )._unsafeUnwrap();
    (await h.workflows().start(workflow.id))._unsafeUnwrap();
    await drain();
    expect(await reasons(inside)).toEqual(['workflow']);
    expect(await reasons(outside)).toEqual(['chained']);
  });
});
