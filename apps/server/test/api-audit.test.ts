import { type AuditDraft, type EngineSignal, ProviderRegistry } from '@cloud-trigger/core';
import { makeJob } from '@cloud-trigger/testing';
import { ORPCError } from '@orpc/server';
import { describe, expect, it } from 'vitest';

import { ApiAudit, AuditTrail, type AuditedCall } from '../src/audit/api-audit.js';
import { OncePerWindow } from '../src/audit/limits.js';
import { auditOutcomeOf } from '../src/audit/outcome.js';
import { AuditSnapshots } from '../src/audit/snapshots.js';
import type { Principal } from '../src/auth/authenticator.js';
import { loadConfig } from '../src/config/config.js';
import { TEST_ENCRYPTION_KEY } from './support/app.js';

const guest: Principal = {
  subject: 'anonymous',
  name: 'Guest',
  via: 'anonymous',
  scopes: ['read', 'write'],
};

const call = (p: Partial<AuditedCall> = {}): AuditedCall => ({
  meta: { action: 'job.pause', resourceType: 'job' },
  principal: guest,
  source: 'api',
  input: { id: 'job-1', reason: 'private' },
  targetField: 'id',
  trail: new AuditTrail(),
  ...p,
});

const setUp = () => {
  const drafts: AuditDraft[] = [];
  const signals: EngineSignal[] = [];
  let now = 0;
  const audit = new ApiAudit(
    {
      record: (...added) => {
        drafts.push(...added);

        return Promise.resolve();
      },
    },
    { now: () => new Date(now) },
    { record: (signal) => signals.push(signal) },
  );

  return {
    audit,
    drafts,
    signals,
    advance: (ms: number) => {
      now += ms;
    },
  };
};
const forbidden = () => Promise.reject(new ORPCError('FORBIDDEN', { message: 'no' }));

describe('ApiAudit', () => {
  it('records a committed change as succeeded even when the response then fails', async () => {
    const { audit, drafts } = setUp();
    const trail = new AuditTrail();
    await expect(
      audit.observe(call({ trail }), () => {
        trail.succeeded({ resource: { name: 'nightly' } });

        return Promise.reject(new Error('output validation'));
      }),
    ).rejects.toThrow('output validation');
    expect(drafts).toEqual([
      expect.objectContaining({
        resource: { type: 'job', id: 'job-1', name: 'nightly' },
        outcome: { status: 'succeeded' },
      }),
    ]);
  });

  it('keeps only the id of a rejected input, and ignores ids that are not short text', async () => {
    const { audit, drafts } = setUp();
    await audit.observe(call(), forbidden).catch(() => undefined);
    await audit.observe(call({ input: { id: 'x'.repeat(101) } }), forbidden).catch(() => undefined);
    await audit.observe(call({ input: 'text' }), forbidden).catch(() => undefined);
    await audit.observe(call({ targetField: undefined }), forbidden).catch(() => undefined);
    expect(drafts.map((draft) => draft.resource.id)).toEqual(['job-1', null, null, null]);
    expect(JSON.stringify(drafts)).not.toContain('private');
  });

  it('limits rejected anonymous calls per minute, apart from sign-ins, and says so once', async () => {
    const { audit, drafts, signals, advance } = setUp();
    const signIn = call({ meta: { action: 'auth.sign_in', resourceType: 'user' } });
    for (let i = 0; i < 65; i++) {
      await audit.observe(call(), forbidden).catch(() => undefined);
    }
    expect(drafts).toHaveLength(61);
    expect(drafts.at(-1)).toMatchObject({
      actor: { kind: 'system' },
      action: 'audit_log.suppressed',
      details: { suppressed: 'rejected requests', limitPerMinute: 60 },
    });
    expect(signals).toHaveLength(5);

    await audit.observe(signIn, forbidden).catch(() => undefined);
    expect(drafts.at(-1)?.action).toBe('auth.sign_in');
    advance(60_000);
    await audit.observe(call(), forbidden).catch(() => undefined);
    expect(drafts).toHaveLength(63);
  });

  it('never limits successful anonymous changes', async () => {
    const { audit, drafts } = setUp();
    for (let i = 0; i < 100; i++) {
      await audit.observe(call(), () => Promise.resolve('ok'));
    }
    expect(drafts).toHaveLength(100);
  });

  it('writes nothing for unaudited routes and skipped calls', async () => {
    const { audit, drafts } = setUp();
    const trail = new AuditTrail();
    trail.skip();
    await audit.observe(call({ trail }), () => 'ok');
    await audit.observe(call({ meta: undefined }), () => 'ok');
    expect(drafts).toEqual([]);
  });
});

describe('auditOutcomeOf', () => {
  it('tells denied from failed and keeps paths but not issue texts', () => {
    expect(auditOutcomeOf(new ORPCError('UNAUTHORIZED', { message: 'who' }))).toEqual({
      status: 'denied',
      code: 'UNAUTHORIZED',
      message: 'who',
      paths: [],
    });
    expect(
      auditOutcomeOf(
        new ORPCError('BAD_REQUEST', {
          message: 'Input validation failed',
          data: { issues: [{ path: ['nodes', 0, { key: 'job' }], message: 'got s3cret' }] },
        }),
      ),
    ).toEqual({
      status: 'failed',
      code: 'BAD_REQUEST',
      message: 'Input validation failed',
      paths: ['nodes.0.job'],
    });
    expect(
      auditOutcomeOf(
        new ORPCError('INVALID_CONFIG', { data: { issues: [{ path: 'target.config.url' }] } }),
      ).paths,
    ).toEqual(['target.config.url']);
  });

  it('hides the text of unexpected errors', () => {
    const outcome = auditOutcomeOf(new Error('postgres://admin:s3cret@db'));
    expect(outcome).toMatchObject({ status: 'failed', code: 'INTERNAL_SERVER_ERROR' });
    expect(outcome.message).not.toContain('s3cret');
  });
});

const at = (ms: number) => new Date(ms);

describe('OncePerWindow', () => {
  it('lets each key through once per window', () => {
    const views = new OncePerWindow(1_000);
    expect([
      views.isFirst('a', at(0)),
      views.isFirst('a', at(999)),
      views.isFirst('b', at(999)),
      views.isFirst('a', at(1_000)),
    ]).toEqual([true, false, true, true]);
  });
});

const trustProxy = (value?: string) =>
  loadConfig({
    DATA_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    ...(value !== undefined && { TRUST_PROXY: value }),
  }).TRUST_PROXY;

describe('TRUST_PROXY', () => {
  it('takes a hop count or addresses, and refuses to trust everyone', () => {
    expect(trustProxy()).toBeUndefined();
    expect(trustProxy('1')).toBe(1);
    expect(trustProxy('loopback, 10.0.0.0/8')).toEqual(['loopback', '10.0.0.0/8']);
    expect(trustProxy('2')).toBe(2);
    for (const unset of ['', 'false', 'False']) {
      expect(trustProxy(unset)).toBeUndefined();
    }
    for (const refused of ['true', '0', '00']) {
      expect(() => trustProxy(refused)).toThrow(/TRUST_PROXY/);
    }
  });

  it.each([
    '0.0.0.0/0',
    '::/0',
    '10.0.0.1, 0.0.0.0/0',
    '0.0.0.0/0.0.0.0',
    '0.0.0.0/1, 128.0.0.0/1',
    '0.0.0.0/128.0.0.0',
    '::/1, 8000::/1',
    '::ffff:0:0/96',
    '::ffff:0.0.0.0/96',
  ])('refuses %s, which covers half of all addresses or more', (range) => {
    expect(() => trustProxy(range)).toThrow(/TRUST_PROXY/);
  });

  it.each(['10.0.0.0/8', '10.0.0.0/255.0.0.0', '10.0.0.1/32', 'fc00::/7', '2001:db8::/96', '::1'])(
    'accepts %s',
    (range) => {
      expect(trustProxy(range)).toEqual([range]);
    },
  );
});

const days = (value: string) =>
  loadConfig({ DATA_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY, AUDIT_RETENTION_DAYS: value })
    .AUDIT_RETENTION_DAYS;

describe('AUDIT_RETENTION_DAYS', () => {
  it('keeps entries forever when it is unset or empty', () => {
    expect(days('')).toBeUndefined();
    expect(days('30')).toBe(30);
    expect(() => days('0')).toThrow(/AUDIT_RETENTION_DAYS/);
  });
});

describe('AuditSnapshots', () => {
  it('sees no change when only the key order of a hidden config differs', () => {
    const snapshots = new AuditSnapshots(new ProviderRegistry());
    const job = makeJob();
    const withConfig = (config: unknown) => ({ ...job, target: { type: 'gone', config } });
    const before = withConfig({ url: '/a', token: 't' });
    expect(snapshots.job(before, withConfig({ token: 't', url: '/a' })).changes).toEqual([]);
    expect(snapshots.job(before, withConfig({ token: 'u', url: '/a' })).changes).toEqual([
      { path: 'target.config', before: '***', after: '***' },
    ]);
  });
});
