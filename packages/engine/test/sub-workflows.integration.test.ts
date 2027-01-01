import { type Workflow, type WorkflowId, WorkflowSpec } from '@cloud-trigger/core';
import { describe, expect, it, vi } from 'vitest';

import { WorkflowRuntime } from '../src/index.js';
import { useHarness } from './harness.js';

const h = useHarness('sub-workflows');

const step = (key: string, path: string, template?: string) => ({
  key,
  kind: 'inline',
  job: {
    target: { type: 'http', config: { method: 'POST', url: `${h.base()}${path}` } },
    ...(template !== undefined && { input: { type: 'template', config: { template } } }),
  },
});
const child = (key: string, workflowId: WorkflowId) => ({ key, kind: 'workflow', workflowId });
const create = async (name: string, nodes: unknown[], extra: Record<string, unknown> = {}) =>
  (await h.workflows().create({ name, nodes, ...extra }))._unsafeUnwrap();
const save = (workflow: Workflow, change: Record<string, unknown>) =>
  h
    .workflows()
    .update(workflow.id, { ...WorkflowSpec.parse(workflow), ...change }, workflow.version);
const start = async (workflow: Workflow) =>
  (await h.workflows().start(workflow.id))._unsafeUnwrap();
const runsOf = async (workflow: Workflow) =>
  (await h.db.workflowRuns.list({ limit: 20, workflowId: workflow.id })).items;
const drain = async () => {
  for (let round = 0; round < 5; round++) {
    await h.settle(h.worker());
  }
};
const issuesOf = async (saved: ReturnType<typeof save>) => {
  const error = (await saved)._unsafeUnwrapErr();

  return error.code === 'invalid_config' ? error.issues : [];
};

describe('sub-workflow steps', () => {
  it('waits for the child and passes what came before and after', async () => {
    const inner = await create('inner', [step('only', '/inner', 'after {{ parent.jobName }}')]);
    const outer = await create(
      'outer',
      [
        step('before', '/before'),
        child('sub', inner.id),
        step('after', '/after', '{{ parent.workflowName }} {{ parent.status }}'),
      ],
      {
        edges: [
          { from: 'before', to: 'sub' },
          { from: 'sub', to: 'after' },
        ],
      },
    );
    const run = await start(outer);
    await h.settle(h.worker());
    const [innerRun] = await runsOf(inner);
    expect(innerRun).toMatchObject({
      reason: 'workflow',
      depth: 1,
      parentNode: { runId: run.id, node: 'sub' },
      idempotencyKey: `wfchild:${run.id}:sub`,
    });
    expect(await runsOf(outer)).toMatchObject([
      { status: 'running', nodes: { sub: { status: 'queued', workflowRunId: innerRun?.id } } },
    ]);
    await drain();
    expect(await runsOf(outer)).toMatchObject([{ status: 'succeeded' }]);
    expect(h.requests.map(({ path, body }) => [path, body])).toEqual([
      ['/before', ''],
      ['/inner', 'after outer · before'],
      ['/after', 'inner succeeded'],
    ]);
  });

  it("takes the child's failure down its own failure edge", async () => {
    const inner = await create('inner', [step('only', '/fail')]);
    const outer = await create('outer', [child('sub', inner.id), step('fix', '/fix')], {
      edges: [{ from: 'sub', to: 'fix', on: 'failed' }],
    });
    await start(outer);
    await drain();
    expect(await runsOf(outer)).toMatchObject([
      { status: 'succeeded', nodes: { sub: { status: 'failed' }, fix: { status: 'succeeded' } } },
    ]);
  });

  it('does not start followers of the child, only of standalone runs', async () => {
    const inner = await create('inner', [step('only', '/inner')]);
    const follower = await create('follower', [step('only', '/follower')], {
      schedule: { type: 'after_workflow', config: { workflowId: inner.id } },
    });
    await start(await create('outer', [child('sub', inner.id)]));
    await drain();
    expect(await runsOf(follower)).toEqual([]);
    await start(inner);
    await drain();
    expect(await runsOf(follower)).toHaveLength(1);
  });

  it('does not start anything outside from inside a child, so nothing can loop', async () => {
    const job = await h.createJob('/inner', { trigger: { type: 'manual', config: {} } });
    const inner = (
      await h.workflows().createFromJob({
        jobId: job.id,
        expectedVersion: job.version,
        step: 'only',
        workflow: { name: 'inner', nodes: [{ key: 'only', kind: 'inline', job }] },
      })
    )._unsafeUnwrap();
    const outer = await create('outer', [child('sub', inner.id)], {
      schedule: { type: 'after_job', config: { jobId: job.id } },
    });
    await start(inner);
    await drain();
    await drain();
    expect((await runsOf(outer)).map((run) => run.reason)).toEqual(['chained']);
    expect(await runsOf(inner)).toHaveLength(2);
  });

  it('passes the random delay on to a child that is the first step', async () => {
    const inner = await create('inner', [step('only', '/inner')]);
    const outer = await create('outer', [child('sub', inner.id)], {
      schedule: {
        type: 'interval',
        config: { every: 1, unit: 'hours' },
        jitterMs: 600_000,
      },
    });
    h.setNow(outer.nextFireAt ?? h.now());
    await h.workflowMonitor().tick();
    const [outerRun] = await runsOf(outer);
    expect(outerRun?.stepsAvailableAt).not.toBeNull();
    expect(await runsOf(inner)).toMatchObject([{ stepsAvailableAt: outerRun?.stepsAvailableAt }]);
  });

  it('fails the step when the child is disabled or gone', async () => {
    const inner = await create('inner', [step('only', '/inner')]);
    const outer = await create('outer', [child('sub', inner.id)]);
    const disabled = (await save(inner, { enabled: false }))._unsafeUnwrap();
    await start(outer);
    await h.workflows().delete(disabled.id);
    await start(outer);
    expect((await runsOf(outer)).map((run) => [run.status, run.nodes['sub']?.reason])).toEqual([
      ['failed', 'The workflow is missing'],
      ['failed', 'The workflow is disabled'],
    ]);
  });

  it('starts the child once and finishes the step after crashes', async () => {
    const inner = await create('inner', [step('only', '/inner')]);
    const outer = await create('outer', [child('sub', inner.id)]);
    const lostStart = vi
      .spyOn(WorkflowRuntime.prototype, 'ensureNodeRun')
      .mockResolvedValueOnce(undefined);
    await start(outer);
    lostStart.mockRestore();
    expect(await runsOf(inner)).toEqual([]);
    await h.workflowMonitor().tick();
    await h.workflowMonitor().tick();
    expect(await runsOf(inner)).toHaveLength(1);

    const lostHandBack = vi
      .spyOn(WorkflowRuntime.prototype, 'handOff')
      .mockImplementation((run) => Promise.resolve(run));
    await drain();
    lostHandBack.mockRestore();
    expect(await runsOf(outer)).toMatchObject([{ status: 'running' }]);
    await h.workflowMonitor().tick();
    expect(await runsOf(outer)).toMatchObject([{ status: 'succeeded' }]);
    expect(h.requests).toHaveLength(1);
  });

  it('cancels children with their parent, and orphans the cancel missed', async () => {
    const inner = await create('inner', [step('only', '/inner')]);
    const middle = await create('middle', [child('sub', inner.id)]);
    const outer = await create('outer', [child('sub', middle.id)]);
    const run = await start(outer);
    (await h.workflows().cancel(run.id))._unsafeUnwrap();
    expect(await runsOf(inner)).toMatchObject([{ status: 'cancelled' }]);
    expect((await h.db.runs.list({ limit: 5 })).items).toMatchObject([{ status: 'cancelled' }]);

    const orphaned = await start(outer);
    const current = await h.db.workflowRuns.get(orphaned.id);
    await h.db.workflowRuns.update(
      { ...orphaned, status: 'cancelled', finishedAt: h.now() },
      current?.version ?? 1,
    );
    await h.workflowMonitor().tick();
    expect((await runsOf(inner)).map((found) => found.status)).toEqual(['cancelled', 'cancelled']);
  });

  it('cancels the step when only the child is cancelled', async () => {
    const inner = await create('inner', [step('only', '/inner')]);
    const outer = await create('outer', [child('sub', inner.id)]);
    await start(outer);
    const [innerRun] = await runsOf(inner);
    if (!innerRun) {
      throw new Error('child did not start');
    }
    (await h.workflows().cancel(innerRun.id))._unsafeUnwrap();
    expect(await runsOf(outer)).toMatchObject([{ status: 'cancelled' }]);
  });

  it('refuses cycles and deep nesting, and stops them at run time too', async () => {
    const first = await create('level 0', [step('only', '/deep')]);
    let top = first;
    for (let level = 1; level <= 5; level++) {
      top = await create(`level ${String(level)}`, [child('sub', top.id)]);
    }
    const tooDeep = await h.workflows().create({ name: 'six', nodes: [child('sub', top.id)] });
    expect(tooDeep._unsafeUnwrapErr()).toMatchObject({
      issues: [{ path: 'nodes.0.workflowId' }],
    });
    expect(await issuesOf(save(first, { nodes: [child('sub', first.id)] }))).toHaveLength(1);
    expect(await issuesOf(save(first, { nodes: [child('sub', top.id)] }))).toMatchObject([
      { message: 'Creates a cycle: "level 5" already contains this workflow' },
    ]);

    await h.db.workflows.update(
      first.id,
      {
        spec: WorkflowSpec.parse({ name: 'level 0', nodes: [child('sub', first.id)] }),
        inlineJobIds: {},
        updatedAt: h.now(),
      },
      first.version,
    );
    const run = await start(first);
    expect(await h.db.workflowRuns.get(run.id)).toMatchObject({ status: 'failed' });
    expect(await runsOf(first)).toHaveLength(6);
  });
});
