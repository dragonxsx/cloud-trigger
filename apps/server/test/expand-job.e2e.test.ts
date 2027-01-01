import 'reflect-metadata';
import { type TestHttpServer, startTestHttpServer } from '@cloud-trigger/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { respondOk, type TestServer, startTestServer } from './support/app.js';
import { errorCode } from './support/client.js';
import { tempSqlite } from './support/databases.js';

const SECRET = 'Bearer e2e-expand-secret';
const sqlite = tempSqlite('expand-e2e');
let server: TestServer;
let target: TestHttpServer;

beforeAll(async () => {
  target = await startTestHttpServer(respondOk);
  server = await startTestServer(sqlite.env, {
    auth: {
      apiKeys: [
        { name: 'writer', key: 'w-key', scopes: ['write'] },
        { name: 'reader', key: 'r-key', scopes: ['read'] },
      ],
    },
  });
});

afterAll(async () => {
  await server.close();
  await target.close();
  sqlite.cleanup();
});

const createJob = () =>
  server.client('w-key').jobs.create({
    name: 'Expand me',
    trigger: { type: 'interval', config: { every: 1, unit: 'hours' } },
    target: {
      type: 'http',
      config: { url: `${target.url}/one`, secretHeaders: { authorization: SECRET } },
    },
  });

const expansion = (job: Awaited<ReturnType<typeof createJob>>) => ({
  jobId: job.id,
  expectedVersion: job.version,
  step: 'first',
  workflow: {
    name: job.name,
    schedule: job.trigger,
    nodes: [
      { key: 'first', kind: 'inline' as const, job },
      {
        key: 'step-2',
        kind: 'inline' as const,
        job: { target: { type: 'http', config: { url: `${target.url}/two` } } },
      },
    ],
    edges: [{ from: 'first', to: 'step-2' }],
  },
});

describe('workflows.createFromJob', () => {
  it('keeps secrets the caller only saw redacted, and audits both records', async () => {
    const job = await createJob();
    expect(job.target.config).toMatchObject({ secretHeaders: { authorization: '***' } });
    const workflow = await server.client('w-key').workflows.createFromJob(expansion(job));
    expect(JSON.stringify(workflow)).not.toContain(SECRET);
    const stored = await server.persistence.workflows.get(workflow.id);
    expect(stored?.nodes[0]).toMatchObject({
      job: { target: { config: { secretHeaders: { authorization: SECRET } } } },
    });
    expect(await server.persistence.jobs.get(job.id)).toMatchObject({
      workflowId: workflow.id,
      target: { config: { secretHeaders: { authorization: SECRET } } },
    });

    const entries = (await server.persistence.auditLog.list({ limit: 10 })).items;
    expect(entries).toContainEqual(
      expect.objectContaining({
        action: 'workflow.create',
        resource: { type: 'workflow', id: workflow.id, name: 'Expand me' },
      }),
    );
    expect(entries).toContainEqual(
      expect.objectContaining({
        action: 'job.update',
        resource: { type: 'job', id: job.id, name: 'Expand me' },
        details: { workflowId: workflow.id },
      }),
    );
    expect(JSON.stringify(entries)).not.toContain(SECRET);
  });

  it('needs the write scope and refuses a second expansion', async () => {
    const job = await createJob();
    expect(await errorCode(server.client('r-key').workflows.createFromJob(expansion(job)))).toBe(
      'FORBIDDEN',
    );
    await server.client('w-key').workflows.createFromJob(expansion(job));
    expect(await errorCode(server.client('w-key').workflows.createFromJob(expansion(job)))).toBe(
      'CONFLICT',
    );
  });

  it('keeps the webhook address and token of an expanded job', async () => {
    const api = server.client('w-key');
    const token = 'expand-hook-token-123';
    const job = await api.jobs.create({
      name: 'On delivery',
      trigger: { type: 'webhook', config: { token } },
      target: { type: 'http', config: { url: `${target.url}/one` } },
    });
    const workflow = await api.workflows.createFromJob(expansion(job));
    expect(JSON.stringify(workflow)).not.toContain(token);
    const response = await fetch(`${server.baseUrl}/hooks/${job.id}/${token}`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'idempotency-key': 'd1' },
      body: 'ctenc:v1:looks-sealed-but-is-not',
    });
    expect(response.status).toBe(202);
    const { items } = await api.workflowRuns.list({ workflowId: workflow.id });
    expect(items).toMatchObject([{ reason: 'event', event: { id: 'd1', body: '' } }]);
    const run = await api.workflowRuns.get({ id: items[0]?.id ?? '' });
    expect(run.event?.body).toBe('ctenc:v1:looks-sealed-but-is-not');
  });
});
