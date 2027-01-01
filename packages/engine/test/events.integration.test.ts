import { setTimeout as sleep } from 'node:timers/promises';

import {
  type Job,
  type SourceMessage,
  type Workflow,
  WorkflowSpec,
  defineEventSource,
  mapSecretResolver,
  silentLogger,
} from '@cloud-trigger/core';
import { signatureHeaders } from '@cloud-trigger/providers-builtin';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { ConsumerSupervisor, EventIngestor, WorkflowRuntime } from '../src/index.js';
import { useHarness } from './harness.js';

const h = useHarness('events');

interface Channel {
  readonly queue: SourceMessage[];
  readonly acked: string[];
  active: number;
  maxActive: number;
}
const channels = new Map<string, Channel>();
const channel = (name: string): Channel => {
  const existing = channels.get(name);
  if (existing) {
    return existing;
  }
  const created: Channel = { queue: [], acked: [], active: 0, maxActive: 0 };
  channels.set(name, created);

  return created;
};

const memorySource = (type: string, exclusive: boolean) =>
  defineEventSource({
    type,
    displayName: 'Memory queue',
    exclusive,
    configSchema: z.object({ channel: z.string() }),
    describe: (config) => `memory ${config.channel}`,
    async subscribe(config, ctx) {
      const state = channel(config.channel);
      state.active++;
      state.maxActive = Math.max(state.maxActive, state.active);
      try {
        while (!ctx.signal.aborted) {
          const next = state.queue[0];
          if (next) {
            await ctx.emit(next);
            state.queue.shift();
            state.acked.push(next.id);
          } else {
            await sleep(10, undefined, { signal: ctx.signal }).catch(() => undefined);
          }
        }
      } finally {
        state.active--;
      }
    },
  });
h.registry.register(memorySource('memq', true), memorySource('memq_shared', false));

const ingestor = (perSecond?: number) =>
  new EventIngestor({
    ...h.db,
    registry: h.registry,
    secrets: mapSecretResolver({ HOOK_TOKEN: 'hook-token-from-store' }),
    clock: h.clock,
    logger: silentLogger,
    runtime: h.workflowRuntime(),
    ...(perSecond !== undefined && { defaultWebhookPerSecond: perSecond }),
  });

const supervisor = (ownerId: string) =>
  new ConsumerSupervisor(
    {
      ...h.db,
      registry: h.registry,
      secrets: mapSecretResolver({}),
      clock: h.clock,
      logger: silentLogger,
      ingestor: ingestor(),
    },
    { ownerId, intervalMs: 50, leaseMs: 1_000, restartDelayMs: 20 },
  );

const waitFor = async (check: () => Promise<boolean> | boolean, timeoutMs = 5_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error('condition not met in time');
    }
    await sleep(20);
  }
};

const webhookJob = (config: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
  h.createJob('/hook-target', {
    trigger: { type: 'webhook', config: { token: 'a-long-enough-token', ...config } },
    input: {
      type: 'template',
      config: { template: '{"order":{{ event.body.id }},"via":"{{ event.source }}"}' },
    },
    target: { type: 'http', config: { method: 'POST', url: `${h.base()}/hook-target` } },
    ...extra,
  });

describe('inbound webhooks', () => {
  it('queues an event run that renders the request into the payload', async () => {
    const job = await webhookJob({});
    expect(job.schedule.nextFireAt).toBeNull();
    expect(job.eventSource).toBeNull();

    const received = await ingestor().receiveWebhook(job.id, {
      token: 'a-long-enough-token',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'evt-1' },
      body: '{"id":7}',
    });
    expect(received._unsafeUnwrap()).toMatchObject({ duplicate: false });
    const [run] = (await h.db.runs.list({ limit: 5, jobId: job.id })).items;
    expect(run).toMatchObject({
      reason: 'event',
      idempotencyKey: `event:${job.id}:evt-1`,
      event: { kind: 'webhook', source: 'webhook', id: 'evt-1', body: '{"id":7}' },
    });

    await h.settle(h.worker());
    expect(h.requests.find((r) => r.path === '/hook-target')?.body).toBe(
      '{"order":7,"via":"webhook"}',
    );
  });

  it.each([{}, { overlap: 'buffer_one' }])(
    'delivers every replay of a failure group to a slow target with policy %j',
    async (policy) => {
      const ids = [1, 2, 3, 4];
      const job = await webhookJob({}, { policy });
      h.route('/hook-target', () => ({ status: 503 }));
      for (const id of ids) {
        await ingestor().receiveWebhook(job.id, {
          token: 'a-long-enough-token',
          headers: { 'content-type': 'application/json', 'idempotency-key': `evt-${id}` },
          body: JSON.stringify({ id }),
        });
        await h.settle(h.worker());
        h.advance(1_000);
      }
      const [group] = (await h.db.runs.failureGroups({ limit: 5 })).items;
      expect(group).toMatchObject({ jobId: job.id, count: 4, failureKey: 'http_assertion:503' });

      h.route('/hook-target', () => ({ status: 200, delayMs: 100 }));
      h.requests.length = 0;
      const { results } = await h.service().replayMany({
        groups: [{ jobId: job.id, failureKey: 'http_assertion:503', finishedTo: h.now() }],
      });
      expect(results.map((r) => r.error)).toEqual([null, null, null, null]);
      expect(results.map((r) => r.runId)).toEqual(results.map((r) => r.runId).toSorted());
      for (const _ of ids) {
        await h.settle(h.worker());
        h.advance(1_000);
      }

      const replays = await h.db.runs.list({ jobId: job.id, reason: 'replay', limit: 10 });
      expect(replays.items.map((run) => run.status)).toEqual(ids.map(() => 'succeeded'));
      expect(h.requests.map((r) => r.body).toSorted()).toEqual(
        ids.map((id) => `{"order":${id},"via":"webhook"}`),
      );
      expect(h.maxInFlight()).toBe(1);
    },
  );

  it('sends the original event again when its run is replayed', async () => {
    const job = await webhookJob({});
    await ingestor().receiveWebhook(job.id, {
      token: 'a-long-enough-token',
      headers: { 'idempotency-key': 'evt-replay' },
      body: '{"id":8}',
    });
    await h.settle(h.worker());
    const [original] = (await h.db.runs.list({ limit: 5, jobId: job.id })).items;
    if (!original) {
      throw new Error('expected an event run');
    }

    const replayed = (await h.service().replay(original.id))._unsafeUnwrap();
    expect(replayed).toMatchObject({ reason: 'replay', idempotencyKey: null });
    expect(replayed.event).toEqual(original.event);
    await h.settle(h.worker());
    expect(h.requests.filter((r) => r.path === '/hook-target').map((r) => r.body)).toEqual([
      '{"order":8,"via":"webhook"}',
      '{"order":8,"via":"webhook"}',
    ]);
  });

  it('runs a redelivered event once, even after its run is pruned', async () => {
    const job = await webhookJob({});
    const deliver = () =>
      ingestor().receiveWebhook(job.id, {
        token: 'a-long-enough-token',
        headers: { 'idempotency-key': 'evt-dup' },
        body: '{"id":1}',
      });
    expect((await deliver())._unsafeUnwrap().duplicate).toBe(false);
    await h.clear(['runs']);
    expect((await deliver())._unsafeUnwrap()).toEqual({
      runId: null,
      workflowRunId: null,
      duplicate: true,
    });
  });

  it('hides jobs behind a wrong token and rejects bad signatures', async () => {
    const job = await webhookJob({ token: '{{secret:HOOK_TOKEN}}', signing: { secret: 'k' } });
    const wrongToken = await ingestor().receiveWebhook(job.id, {
      token: 'nope-nope-nope-nope',
      headers: {},
      body: '{}',
    });
    expect(wrongToken._unsafeUnwrapErr().code).toBe('not_found');

    const unsigned = await ingestor().receiveWebhook(job.id, {
      token: 'hook-token-from-store',
      headers: {},
      body: '{"id":1}',
    });
    expect(unsigned._unsafeUnwrapErr().code).toBe('unauthorized');

    const signed = signatureHeaders(
      { header: 'x-signature', timestampHeader: 'x-signature-timestamp' },
      { secret: 'k', body: '{"id":1}', now: h.now() },
    );
    const accepted = await ingestor().receiveWebhook(job.id, {
      token: 'hook-token-from-store',
      headers: signed,
      body: '{"id":1}',
    });
    expect(accepted.isOk()).toBe(true);
  });

  it('rate-limits deliveries per job and refuses paused jobs', async () => {
    const job = await webhookJob({ rateLimit: { perSecond: 1 } });
    const deliver = (id: string) =>
      ingestor().receiveWebhook(job.id, {
        token: 'a-long-enough-token',
        headers: { 'idempotency-key': id },
        body: '{"id":1}',
      });
    expect((await deliver('a')).isOk()).toBe(true);
    const limited = await deliver('b');
    expect(limited._unsafeUnwrapErr()).toMatchObject({
      code: 'rate_limited',
      retryAfterSeconds: 1,
    });
    h.advance(1_000);
    expect((await deliver('c')).isOk()).toBe(true);

    await h.service().pause(job.id, 'maintenance');
    h.advance(1_000);
    expect((await deliver('d'))._unsafeUnwrapErr().code).toBe('job_paused');
  });

  it('does not accept webhooks for jobs with other triggers', async () => {
    const job = await h.createJob('/scheduled');
    const result = await ingestor().receiveWebhook(job.id, {
      token: 'a-long-enough-token',
      headers: {},
      body: '',
    });
    expect(result._unsafeUnwrapErr().code).toBe('not_found');
  });
});

const sourceJob = (type: string, name: string) =>
  h.createJob(`/consumed-${name}`, {
    trigger: { type, config: { channel: name } },
    input: { type: 'event', config: {} },
    target: { type: 'http', config: { method: 'POST', url: `${h.base()}/consumed-${name}` } },
  });

describe('queue consumers', () => {
  it('lets exactly one replica consume an exclusive source and fails over', async () => {
    const job = await sourceJob('memq', 'orders');
    expect(job.eventSource).toBe('memq');
    const [a, b] = [supervisor('a'), supervisor('b')];
    await a.tick();
    await b.tick();
    expect(a.activeSubscriptions).toEqual([job.id]);
    expect(b.activeSubscriptions).toEqual([]);

    channel('orders').queue.push(
      { id: 'm1', body: '{"n":1}', headers: { 'content-type': 'application/json' } },
      { id: 'm2', body: '{"n":2}', headers: {} },
    );
    await waitFor(() => channel('orders').acked.length === 2);
    const runs = (await h.db.runs.list({ limit: 10, jobId: job.id })).items;
    expect(
      runs.map((r) => r.idempotencyKey ?? '').toSorted((left, right) => left.localeCompare(right)),
    ).toEqual([`event:${job.id}:m1`, `event:${job.id}:m2`]);
    expect(runs.every((r) => r.reason === 'event' && r.event?.kind === 'message')).toBe(true);

    await a.stop();
    await b.tick();
    expect(b.activeSubscriptions).toEqual([job.id]);
    expect(channel('orders').maxActive).toBe(1);
    await b.stop();

    const worker = h.worker();
    await waitFor(async () => {
      await worker.tick();
      h.advance(2_000);

      return h.requests.filter((r) => r.path === '/consumed-orders').length === 2;
    });
    await worker.stop();
    expect(
      h.requests
        .filter((r) => r.path === '/consumed-orders')
        .map((r) => r.body)
        .toSorted(),
    ).toEqual(['{"n":1}', '{"n":2}']);
  });

  it('runs non-exclusive sources on every replica and stops when the job is paused', async () => {
    const job = await sourceJob('memq_shared', 'shared');
    const [a, b] = [supervisor('a'), supervisor('b')];
    await a.tick();
    await b.tick();
    expect(channel('shared').active).toBe(2);

    await h.service().pause(job.id, 'stop');
    await a.tick();
    await b.tick();
    expect(a.activeSubscriptions).toEqual([]);
    await waitFor(() => channel('shared').active === 0);
    await a.stop();
    await b.stop();
  });

  it('keeps unacknowledged messages when the run cannot be queued', async () => {
    const job = await sourceJob('memq', 'paused');
    const consumer = supervisor('a');
    await consumer.tick();
    await h.db.jobs.patchSchedule(job.id, {}, { pausedReason: 'held' });
    channel('paused').queue.push({ id: 'p1', body: 'x', headers: {} });
    await sleep(100);
    expect(channel('paused').acked).toEqual([]);
    expect(channel('paused').queue).toHaveLength(1);
    await consumer.stop();
  });
});

const step = (key: string, path: string, extra: Record<string, unknown> = {}) => ({
  key,
  kind: 'inline',
  job: {
    target: { type: 'http', config: { method: 'POST', url: `${h.base()}${path}` } },
    ...extra,
  },
});
const template = (text: string) => ({ input: { type: 'template', config: { template: text } } });
const create = async (schedule: unknown, extra: Record<string, unknown> = {}) =>
  (
    await h.workflows().create({
      name: 'on event',
      schedule,
      nodes: [step('a', '/a', template('got {{ event.body.order }}')), step('b', '/b')],
      edges: [{ from: 'a', to: 'b' }],
      ...extra,
    })
  )._unsafeUnwrap();
const runsOf = async (workflow: Workflow) =>
  (await h.db.workflowRuns.list({ limit: 20, workflowId: workflow.id })).items;
const drain = async () => {
  for (let round = 0; round < 4; round++) {
    await h.settle(h.worker());
  }
};
const hook = { type: 'webhook', config: { token: 'a-long-enough-token' } };
const deliver = (
  id: Parameters<EventIngestor['receiveWebhook']>[0],
  key: string,
  body = '{"order":7}',
) =>
  ingestor().receiveWebhook(id, {
    token: 'a-long-enough-token',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body,
  });
const expand = async (job: Job) =>
  (
    await h.workflows().createFromJob({
      jobId: job.id,
      expectedVersion: job.version,
      step: 'first',
      workflow: {
        name: job.name,
        schedule: job.trigger,
        nodes: [{ key: 'first', kind: 'inline', job }, step('b', '/b')],
        edges: [{ from: 'first', to: 'b' }],
      },
    })
  )._unsafeUnwrap();

describe('workflows that start from events', () => {
  it('starts once per webhook delivery and passes the event to the first step', async () => {
    const workflow = await create(hook);
    const first = (await deliver(workflow.id, 'd1'))._unsafeUnwrap();
    expect(first).toMatchObject({ runId: null, duplicate: false });
    expect((await deliver(workflow.id, 'd1'))._unsafeUnwrap()).toMatchObject({
      workflowRunId: null,
      duplicate: true,
    });
    await drain();
    expect(await runsOf(workflow)).toMatchObject([
      { id: first.workflowRunId, reason: 'event', status: 'succeeded' },
    ]);
    expect(h.requests.map(({ path, body }) => [path, body])).toEqual([
      ['/a', 'got 7'],
      ['/b', ''],
    ]);
    const { id, version } = workflow;
    await h.workflows().update(id, { ...WorkflowSpec.parse(workflow), enabled: false }, version);
    expect((await deliver(workflow.id, 'd2'))._unsafeUnwrapErr().code).toBe('job_paused');
  });

  it('keeps the webhook address and the deliveries of an expanded job', async () => {
    const job = await h.createJob('/first', { trigger: hook });
    (await deliver(job.id, 'before'))._unsafeUnwrap();
    const workflow = await expand(job);
    expect((await deliver(job.id, 'before'))._unsafeUnwrap().duplicate).toBe(true);
    expect((await deliver(job.id, 'after'))._unsafeUnwrap().workflowRunId).not.toBeNull();
    expect((await deliver(workflow.id, 'after'))._unsafeUnwrap().duplicate).toBe(true);
    expect(await runsOf(workflow)).toHaveLength(1);
    expect(
      (
        await ingestor().receiveWebhook(job.id, { token: 'nope', headers: {}, body: '' })
      )._unsafeUnwrapErr().code,
    ).toBe('not_found');
  });

  it('hands a queue subscription over to the workflow under the same identity', async () => {
    const job = await h.createJob('/first', {
      trigger: { type: 'memq', config: { channel: 'orders' } },
    });
    const consumer = supervisor('one');
    await consumer.tick();
    expect(consumer.activeSubscriptions).toEqual([job.id]);
    const workflow = await expand(job);
    channel('orders').queue.push({ id: 'm1', body: 'one', headers: {} });
    await consumer.tick();
    expect(consumer.activeSubscriptions).toEqual([job.id]);
    await waitFor(async () => (await runsOf(workflow)).length === 1);
    await consumer.stop();
    expect((await h.db.runs.list({ limit: 10, jobId: job.id })).items).toMatchObject([
      { reason: 'workflow', event: { id: 'm1' } },
    ]);
  });

  it('follows jobs and workflows, and workflows follow on from each other', async () => {
    const job = await h.createJob('/job', { trigger: { type: 'manual', config: {} } });
    const second = await create(
      { type: 'after_job', config: { jobId: job.id } },
      { nodes: [step('a', '/second', template('after {{ parent.jobName }}'))], edges: [] },
    );
    const third = await create(
      { type: 'after_workflow', config: { workflowId: second.id } },
      { nodes: [step('a', '/third', template('after {{ parent.workflowName }}'))], edges: [] },
    );
    const follower = await h.createJob('/follower', {
      trigger: { type: 'after_workflow', config: { workflowId: third.id } },
      target: step('', '/follower').job.target,
      ...template('{{ parent.status }}'),
    });
    const onFailure = await h.createJob('/never', {
      trigger: { type: 'after_workflow', config: { workflowId: third.id, on: ['failed'] } },
    });
    expect(await h.service().dependencies(job.id)).toMatchObject({
      downstreamWorkflows: [{ id: second.id }],
    });
    (await h.service().runNow(job.id))._unsafeUnwrap();
    await drain();
    expect(h.requests.map(({ path, body }) => [path, body])).toEqual([
      ['/job', ''],
      ['/second', `after ${job.name}`],
      ['/third', 'after on event'],
      ['/follower', 'succeeded'],
    ]);
    expect((await h.db.runs.list({ limit: 5, jobId: onFailure.id })).total).toBe(0);
    expect(await runsOf(third)).toMatchObject([
      { reason: 'chained', parentWorkflow: { workflowId: second.id }, handoffPending: false },
    ]);
    expect(follower.upstreamWorkflowIds).toEqual([third.id]);
  });

  it('starts followers lost in a crash, exactly once', async () => {
    const upstream = await create(null, { nodes: [step('a', '/a')], edges: [] });
    const follower = await create(
      { type: 'after_workflow', config: { workflowId: upstream.id } },
      { nodes: [step('a', '/b')], edges: [] },
    );
    const finish = vi
      .spyOn(WorkflowRuntime.prototype, 'handOff')
      .mockImplementation((run) => Promise.resolve(run));
    (await h.workflows().start(upstream.id))._unsafeUnwrap();
    await drain();
    finish.mockRestore();
    expect(await runsOf(follower)).toEqual([]);
    await h.workflowMonitor().tick();
    await h.workflowMonitor().tick();
    expect(await runsOf(follower)).toHaveLength(1);
  });

  it('refuses start cycles through jobs, workflows and steps', async () => {
    const job = await h.createJob('/job');
    const workflow = await expand(job);
    const after = await h.createJob('/after', {
      trigger: { type: 'after_job', config: { jobId: job.id } },
    });
    const issuesFor = async (schedule: unknown) => {
      const saved = await h
        .workflows()
        .update(workflow.id, { ...WorkflowSpec.parse(workflow), schedule }, workflow.version);
      const error = saved._unsafeUnwrapErr();

      return error.code === 'invalid_config' ? error.issues : [];
    };
    expect(await issuesFor({ type: 'after_job', config: { jobId: after.id } })).toMatchObject([
      {
        path: 'schedule.config.jobId',
        message: 'Creates a cycle: "job /after" already runs after this workflow',
      },
    ]);
    expect(await issuesFor({ type: 'after_job', config: { jobId: job.id } })).toHaveLength(1);
    expect(
      await issuesFor({ type: 'after_workflow', config: { workflowId: workflow.id } }),
    ).toHaveLength(1);
  });

  it('delays only the first steps by the random delay', async () => {
    const workflow = await create({
      type: 'interval',
      config: { every: 1, unit: 'hours' },
      jitterMs: 600_000,
    });
    h.setNow(workflow.nextFireAt ?? h.now());
    await h.workflowMonitor().tick();
    const [run] = await runsOf(workflow);
    expect(run?.stepsAvailableAt?.getTime()).toBeGreaterThanOrEqual(h.now().getTime());
    const [pending] = (await h.db.runs.list({ limit: 5 })).items;
    expect(pending).toMatchObject({ availableAt: run?.stepsAvailableAt });
  });
});
