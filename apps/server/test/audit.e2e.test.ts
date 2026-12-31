import 'reflect-metadata';
import { AuthMethods, type AuditEntry } from '@cloud-trigger/core';
import { type TestHttpServer, startTestHttpServer } from '@cloud-trigger/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  API_KEYS,
  type TestServer,
  createTestApp,
  listenNest,
  respondOk,
  startTestServer,
  testConfig,
} from './support/app.js';
import { createClient, errorCode } from './support/client.js';
import { type TempSqlite, tempSqlite } from './support/databases.js';

const UUID = /^[0-9a-f]{8}-/;
const PASSWORD = 'canary-password-1';
let sqlite: TempSqlite;
let server: TestServer;
let target: TestHttpServer;
let mark: string | undefined;

beforeAll(async () => {
  sqlite = tempSqlite('audit');
  target = await startTestHttpServer(respondOk);
  server = await startTestServer({ ...sqlite.env, TRUST_PROXY: '1' }, { auth: API_KEYS });
});

afterAll(async () => {
  await server.close();
  await target.close();
  sqlite.cleanup();
});

const everything = async () => (await server.persistence.auditLog.list({ limit: 1_000 })).items;

beforeEach(async () => {
  mark = (await everything())[0]?.id;
});

const written = async (): Promise<AuditEntry[]> =>
  (await everything()).filter((entry) => mark === undefined || entry.id > mark).toReversed();
const actions = async () => (await written()).map((entry) => entry.action);

const admin = () => server.client('a-key');
const jobSpec = (name: string, config: Record<string, unknown> = {}) => ({
  name,
  trigger: { type: 'interval', config: { every: 1, unit: 'hours' } },
  target: { type: 'http', config: { method: 'GET', url: `${target.url}/ok`, ...config } },
});

describe('audited changes', () => {
  it('records who changed which fields, from where', async () => {
    const api = createClient(server.baseUrl, {
      'x-api-key': 'w-key',
      'x-forwarded-for': '198.51.100.1, 203.0.113.9',
      'user-agent': 'audit-test',
    });
    const job = await api.jobs.create(jobSpec('nightly'));
    const updated = await api.jobs.update({
      ...jobSpec('nightly', { method: 'POST' }),
      id: job.id,
      expectedVersion: job.version,
      tags: ['billing'],
    });
    await api.jobs.pause({ id: job.id });
    await api.jobs.resume({ id: job.id });
    await api.jobs.run({ id: job.id });
    await api.jobs.delete({ id: job.id });

    const entries = await written();
    expect(entries.map((entry) => entry.action)).toEqual([
      'job.create',
      'job.update',
      'job.pause',
      'job.resume',
      'job.run',
      'job.delete',
    ]);
    for (const entry of entries) {
      expect(entry).toMatchObject({
        actor: { kind: 'api_key', name: 'writer' },
        resource: { type: 'job', id: job.id, name: 'nightly' },
        outcome: { status: 'succeeded' },
        origin: { source: 'api', ip: '203.0.113.9', userAgent: 'audit-test' },
      });
      expect(entry.origin.requestId).toMatch(UUID);
      expect(entry.actor.id).toMatch(UUID);
    }
    expect(entries[1]?.changes).toEqual([
      { path: 'tags', before: [], after: ['billing'] },
      { path: 'target.config.method', before: 'GET', after: 'POST' },
    ]);
    expect(entries[2]?.changes).toEqual([
      { path: 'pausedReason', before: null, after: 'Paused by user' },
    ]);
    expect(updated.version).toBe(2);
  });

  it('covers groups, environments, connections and extracted connections', async () => {
    const api = admin();
    const group = await api.groups.create({ name: 'Payments' });
    await api.groups.update({
      name: 'Payments',
      description: 'money',
      id: group.id,
      expectedVersion: 1,
    });
    await api.groups.delete({ id: group.id });
    await api.environments.create({ key: 'staging', name: 'Staging' });
    await api.environments.update({ key: 'staging', name: 'Stage', expectedVersion: 1 });
    await errorCode(api.environments.update({ key: 'staging', name: 'Late', expectedVersion: 1 }));
    await api.environments.delete({ key: 'staging' });
    const job = await api.jobs.create(jobSpec('inline'));
    const extraction = {
      id: job.id,
      slot: { kind: 'target' as const },
      key: 'extracted',
      expectedVersion: job.version,
    };
    await api.jobs.extractConnection(extraction);
    await api.jobs.extractConnection({ ...extraction, dryRun: false });
    await api.connections.test({ type: 'http', key: 'extracted', config: { baseUrl: target.url } });
    await api.jobs.delete({ id: job.id });
    await api.connections.delete({ key: 'extracted' });

    expect(await actions()).toEqual([
      'group.create',
      'group.update',
      'group.delete',
      'environment.create',
      'environment.update',
      'environment.update',
      'environment.delete',
      'job.create',
      'connection.create',
      'job.extract_connection',
      'connection.test',
      'job.delete',
      'connection.delete',
    ]);
    const entries = await written();
    expect(entries[1]?.changes).toEqual([{ path: 'description', before: '', after: 'money' }]);
    expect(entries[4]?.changes).toEqual([{ path: 'name', before: 'Staging', after: 'Stage' }]);
    expect(entries[4]?.resource.name).toBe('Staging');
    expect(entries[5]).toMatchObject({
      resource: { id: 'staging', name: 'Stage' },
      outcome: { status: 'failed', code: 'CONFLICT' },
    });
    expect(entries[8]?.origin.requestId).toBe(entries[9]?.origin.requestId);
    expect(entries[10]).toMatchObject({
      resource: { id: 'extracted', name: entries[8]?.resource.name },
      details: { config: { baseUrl: target.url } },
    });
  });

  it('covers workflows, their inline jobs and decisions', async () => {
    const api = admin();
    const inline = { target: jobSpec('x').target };
    const workflow = await api.workflows.create({
      name: 'release',
      nodes: [
        { key: 'gate', kind: 'approval' },
        { key: 'ship', kind: 'inline', job: inline },
      ],
      edges: [{ from: 'gate', to: 'ship' }],
    });
    const run = await api.workflows.run({ id: workflow.id });
    await api.workflowRuns.reject({ id: run.id, node: 'gate', reason: 'not today' });
    await api.workflows.delete({ id: workflow.id });
    await api.workflows.delete({ id: workflow.id });

    const entries = await written();
    expect(entries.map((entry) => entry.action)).toEqual([
      'workflow.create',
      'workflow.run',
      'workflow_run.reject',
      'workflow.delete',
    ]);
    expect(entries[0]?.details).toMatchObject({
      inlineJobs: [{ node: 'ship', change: 'created' }],
    });
    expect(entries[2]).toMatchObject({
      resource: { id: run.id, name: 'release' },
      details: { node: 'gate', reason: 'not today' },
    });
    expect(entries[3]?.details).toMatchObject({
      inlineJobs: [{ node: 'ship', change: 'deleted' }],
    });
  });

  it('keeps a trace of inline jobs removed by a delete that lost a race', async () => {
    const api = admin();
    const workflow = await api.workflows.create({
      name: 'raced',
      nodes: [{ key: 'ship', kind: 'inline', job: { target: jobSpec('x').target } }],
    });
    const { workflows } = server.persistence;
    const remove = workflows.delete.bind(workflows);
    Object.assign(workflows, { delete: () => Promise.resolve(false) });
    expect(await api.workflows.delete({ id: workflow.id })).toEqual({ deleted: false });
    Object.assign(workflows, { delete: remove });
    expect((await written()).at(-1)).toMatchObject({
      action: 'workflow.delete',
      resource: { name: 'raced' },
      outcome: { status: 'failed', code: 'CONFLICT' },
      details: { partial: true, inlineJobs: [{ node: 'ship', change: 'deleted' }] },
    });
    await api.workflows.delete({ id: workflow.id });
  });

  it('writes one entry per imported job under one request, and marks refused imports failed', async () => {
    const api = admin();
    const kept = await api.jobs.create(jobSpec('import-kept'));
    const yaml = await (await api.jobs.export({})).text();
    await api.jobs.import({ yaml, dryRun: true });
    await api.jobs.import({
      yaml: yaml.replace('method: GET', 'method: POST'),
      dryRun: false,
    });
    await api.jobs.import({ yaml: 'name: broken\nsecret: canary-yaml', dryRun: false });
    await api.jobs.delete({ id: kept.id });

    const [, exported, updated, imported, refused] = await written();
    expect(await actions()).toEqual([
      'job.create',
      'job.export',
      'job.update',
      'job.import',
      'job.import',
      'job.delete',
    ]);
    expect(exported?.details).toMatchObject({ jobs: 1 });
    expect(updated?.changes).toEqual([
      { path: 'target.config.method', before: 'GET', after: 'POST' },
    ]);
    expect(updated?.origin.requestId).toBe(imported?.origin.requestId);
    expect(imported?.details).toMatchObject({ mode: 'upsert', jobsWritten: 1 });
    expect(refused?.outcome).toMatchObject({ status: 'failed', code: 'INVALID_CONFIG' });
    expect(JSON.stringify(refused)).not.toContain('canary-yaml');
  });
});

const missing = '0190a000-0000-7000-8000-000000000009';
const post = (path: string, headers: Record<string, string>) =>
  fetch(`${server.baseUrl}/api${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify({ id: missing, name: '' }),
  });

describe('refused changes', () => {
  it('records missing scope, invalid input, missing resources and version conflicts', async () => {
    const api = server.client('w-key');
    expect(await errorCode(server.client('r-key').jobs.delete({ id: missing }))).toBe('FORBIDDEN');
    await fetch(`${server.baseUrl}/api/jobs`, {
      method: 'POST',
      headers: { 'x-api-key': 'w-key', 'content-type': 'application/json' },
      body: JSON.stringify({ name: '', trigger: { type: 'manual' }, target: { type: 'http' } }),
    });
    expect(await errorCode(api.jobs.pause({ id: missing }))).toBe('NOT_FOUND');
    const job = await api.jobs.create(jobSpec('contested'));
    expect(
      await errorCode(api.jobs.update({ ...jobSpec('other'), id: job.id, expectedVersion: 7 })),
    ).toBe('CONFLICT');

    const entries = await written();
    expect(entries.map((entry) => [entry.action, entry.outcome.status])).toEqual([
      ['job.delete', 'denied'],
      ['job.create', 'failed'],
      ['job.pause', 'failed'],
      ['job.create', 'succeeded'],
      ['job.update', 'failed'],
    ]);
    expect(entries[0]).toMatchObject({
      actor: { name: 'reader' },
      resource: { id: missing, name: null },
      outcome: { code: 'FORBIDDEN' },
    });
    expect(entries[1]?.outcome).toMatchObject({ code: 'BAD_REQUEST', paths: ['name'] });
    expect(entries[4]).toMatchObject({ resource: { id: job.id, name: 'contested' }, changes: [] });
  });

  it('does not file a refused creation or sign-in under an id the caller made up', async () => {
    await post('/jobs', { 'x-api-key': 'w-key' });
    await post('/auth/login', {});
    expect((await written()).map((entry) => [entry.action, entry.resource.id])).toEqual([
      ['job.create', null],
      ['auth.sign_in', null],
    ]);
  });

  it('leaves out requests without valid credentials', async () => {
    expect(await errorCode(server.client().jobs.delete({ id: missing }))).toBe('UNAUTHORIZED');
    expect(await errorCode(server.client('nope').jobs.delete({ id: missing }))).toBe(
      'UNAUTHORIZED',
    );
    expect(await written()).toEqual([]);
  });
});

describe('people and keys', () => {
  it('records accounts, sign-ins and keys without their secrets', async () => {
    const api = admin();
    const user = await api.users.create({
      username: 'ada',
      password: PASSWORD,
      scopes: ['read'],
    });
    const { token } = await server.client().auth.login({ username: 'ADA', password: PASSWORD });
    const ada = createClient(server.baseUrl, { authorization: `Bearer ${token}` });
    const changed = `${PASSWORD}-new`;
    await ada.auth.changePassword({ currentPassword: PASSWORD, newPassword: changed });
    await errorCode(server.client().auth.login({ username: 'ada', password: 'canary-wrong' }));
    await errorCode(server.client().auth.login({ username: 'canary-typed', password: 'x' }));
    const { version } = await api.users.get({ id: user.id });
    await api.users.update({
      id: user.id,
      expectedVersion: version,
      scopes: ['write'],
      disabled: false,
    });
    await api.users.resetPassword({ id: user.id, password: `${PASSWORD}-reset` });
    await api.users.delete({ id: user.id });
    const key = await api.apiKeys.create({ name: 'ci', scopes: ['write'] });
    await api.apiKeys.revoke({ id: key.id });

    const entries = await written();
    expect(entries.map((entry) => [entry.action, entry.actor.name, entry.resource.name])).toEqual([
      ['user.create', 'admin', 'ada'],
      ['auth.sign_in', 'ada', 'ada'],
      ['auth.change_password', 'ada', 'ada'],
      ['auth.sign_in', 'Anonymous', 'ada'],
      ['auth.sign_in', 'Anonymous', null],
      ['user.update', 'admin', 'ada'],
      ['user.reset_password', 'admin', 'ada'],
      ['user.delete', 'admin', 'ada'],
      ['api_key.create', 'admin', 'ci'],
      ['api_key.revoke', 'admin', 'ci'],
    ]);
    expect(entries[1]?.actor).toEqual({ kind: 'user', id: user.id, name: 'ada' });
    expect(entries[3]?.outcome.status).toBe('denied');
    expect(entries[4]?.details).toEqual({ knownAccount: false });
    expect(entries[5]?.changes).toEqual([{ path: 'scopes', before: ['read'], after: ['write'] }]);
    const text = JSON.stringify(entries);
    expect(text).not.toContain('canary');
    expect(text).not.toContain(key.key);
    expect(text).not.toContain(token);
    expect(text).not.toContain('argon2');
  });

  it('records sign-in settings by field', async () => {
    const api = admin();
    await api.users.create({ username: 'keeper', password: PASSWORD, scopes: ['admin'] });
    const { version, updatedAt: _at, ...methods } = await api.authSettings.get({});
    await api.authSettings.update({
      ...methods,
      local: { ...methods.local, sessionTtlMinutes: 60 },
      expectedVersion: version,
    });
    await api.authSettings.rotateSessionSecret({});

    const [, update, rotate] = await written();
    expect(update?.changes).toEqual([{ path: 'local.sessionTtlMinutes', before: 720, after: 60 }]);
    expect(rotate).toMatchObject({ action: 'auth_settings.rotate_session_secret', changes: [] });
    const secret = (await server.persistence.authSettings.get())?.sessionSecret ?? 'missing';
    expect(JSON.stringify(await written())).not.toContain(secret);
  });

  it('never stores a provider secret, but shows that one changed', async () => {
    const api = admin();
    const connection = (token: string, extra: Record<string, unknown> = {}) => ({
      key: 'vault',
      type: 'http',
      config: { baseUrl: target.url, auth: { type: 'bearer', token } },
      ...extra,
    });
    await api.environments.create({ key: 'prod' });
    await api.connections.create(connection('canary-a'));
    await api.connections.update({
      ...connection('canary-b', {
        overlays: [
          { environment: 'prod', config: { auth: { type: 'bearer', token: 'canary-c' } } },
        ],
      }),
      expectedVersion: 1,
    });
    await api.connections.test({
      type: 'http',
      config: { baseUrl: target.url, auth: { type: 'basic', username: 'u', password: 'canary-d' } },
    });
    await api.connections.test({
      ...connection('***'),
      overlay: { environment: 'prod', config: { baseUrl: 'http://127.0.0.1:1' } },
    });
    const job = await api.jobs.create({
      ...jobSpec('hooked', { secretHeaders: { 'x-token': 'canary-e' } }),
      trigger: { type: 'webhook', config: { token: 'canary-webhook-token-0123456789' } },
      notifications: [
        {
          on: ['failure'],
          notifier: { type: 'slack', config: { url: 'https://hooks.test/canary-f' } },
        },
      ],
    });
    await api.jobs.delete({ id: job.id });
    await api.connections.delete({ key: 'vault' });

    const entries = await written();
    expect(entries).toHaveLength(8);
    expect(entries[4]?.details).toMatchObject({
      environment: 'prod',
      config: { baseUrl: 'http://127.0.0.1:1' },
      reachable: false,
    });
    expect(entries[2]?.changes).toContainEqual({
      path: 'config.auth.token',
      before: '***',
      after: '***',
    });
    const text = JSON.stringify(entries);
    expect(text).not.toContain('canary');
    expect(text).not.toContain('secret:');
  });
});

describe('reading the audit log', () => {
  it('is for admins, filters, pages and records the first look only', async () => {
    expect(await errorCode(server.client('w-key').auditLog.list({}))).toBe('FORBIDDEN');
    const api = admin();
    const group = await api.groups.create({ name: 'Filtered' });
    const found = await api.auditLog.list({
      resourceType: 'group',
      resourceId: group.id,
      outcome: 'succeeded',
      from: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(found.items.map((entry) => entry.action)).toEqual(['group.create']);
    const page = await api.auditLog.list({ limit: 2 });
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
    expect(await errorCode(api.auditLog.list({ actorId: 'x' }))).toBe('BAD_REQUEST');

    expect((await written()).map((entry) => [entry.action, entry.outcome.status])).toEqual([
      ['audit_log.view', 'denied'],
      ['group.create', 'succeeded'],
      ['audit_log.view', 'succeeded'],
      ['audit_log.view', 'failed'],
    ]);
  });
});

describe('first-run setup', () => {
  it('records the first admin as the actor', async () => {
    const db = tempSqlite('audit-setup');
    const token = 'canary-setup-token-1';
    const { app, persistence } = await createTestApp(
      testConfig({ ...db.env, SETUP_TOKEN: token }),
      { auth: false },
    );
    await app.init();
    const client = createClient(await listenNest(app));
    const setup = {
      admin: { username: 'root', password: PASSWORD },
      methods: AuthMethods.parse({}),
    };
    expect(await errorCode(client.setup.complete({ token: 'wrong', ...setup }))).toBe(
      'UNAUTHORIZED',
    );
    await client.setup.complete({ token, ...setup });

    const entries = (await persistence.auditLog.list({ limit: 10 })).items;
    expect(entries.map((entry) => [entry.action, entry.actor.name, entry.outcome.status])).toEqual([
      ['auth.setup', 'root', 'succeeded'],
      ['auth.setup', 'Anonymous', 'denied'],
    ]);
    expect(JSON.stringify(entries)).not.toContain('canary');
    await app.close();
    db.cleanup();
  });
});

describe('a broken audit log', () => {
  it('never blocks the change', async () => {
    const db = tempSqlite('audit-broken');
    const broken = await startTestServer(db.env);
    const Metric = z.string().regex(/cloud_trigger_audit_write_failures_total\S* [1-9]/);
    Object.assign(broken.persistence.auditLog, {
      record: () => Promise.reject(new Error('disk full')),
    });
    const group = await broken.client().groups.create({ name: 'Still here' });
    expect((await broken.client().groups.get({ id: group.id })).name).toBe('Still here');
    Metric.parse(await (await fetch(`${broken.baseUrl}/metrics`)).text());
    await broken.close();
    db.cleanup();
  });
});
