import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { ConnectionSpec } from '../domain/connection.js';
import { JobSpec } from '../domain/job.js';
import { redactSecret } from './redact.js';
import { ProviderRegistry } from './registry.js';
import { defineTarget, secret } from './sdk.js';
import { SecretFields } from './secret-fields.js';

const target = defineTarget({
  type: 'known',
  displayName: 'Known',
  configSchema: z.object({
    url: z.string(),
    auth: z
      .discriminatedUnion('type', [
        z.object({ type: z.literal('bearer'), token: secret(z.string()) }),
        z.object({ type: z.literal('none') }),
      ])
      .optional(),
    headers: z.record(z.string(), z.string()).optional(),
    retries: z.int().optional(),
    ratio: z.number().optional(),
    verify: z.boolean().optional(),
    codes: z.array(z.string()).optional(),
    note: z.string().nullable().optional(),
    body: z.union([z.string(), z.object({ text: z.string() })]).optional(),
    payload: z.unknown().optional(),
  }),
  execute: () => Promise.reject(new Error('unused')),
});
const registry = new ProviderRegistry().register(target);

const job = (type: string, config: unknown) =>
  JobSpec.parse({
    name: 'j',
    trigger: { type: 'gone', config: { token: 'trigger-secret' } },
    target: { type, config },
  });

describe('SecretFields', () => {
  const lenient = new SecretFields(registry);
  const strict = new SecretFields(registry, { undescribedIsSecret: true });

  it('passes the config of an unregistered provider through unless told otherwise', () => {
    const spec = job('known', { url: '/a' });
    expect(lenient.job(spec, redactSecret).trigger.config).toEqual({ token: 'trigger-secret' });
    expect(strict.job(spec, redactSecret).trigger.config).toBe('***');
    expect(strict.job(spec, redactSecret).target.config).toEqual({ url: '/a' });
  });

  it('treats a union value no branch describes as a secret in strict mode', () => {
    const spec = job('known', { url: '/a', auth: { type: 'removed', password: 'p' } });
    expect(strict.job(spec, redactSecret).target.config).toEqual({ url: '/a', auth: '***' });
    const bearer = job('known', { url: '/a', auth: { type: 'bearer', token: 't' } });
    expect(strict.job(bearer, redactSecret).target.config).toEqual({
      url: '/a',
      auth: { type: 'bearer', token: '***' },
    });
  });

  it.each([
    ['text where a union of objects belongs', { auth: 'Bearer leak' }, { auth: '***' }],
    ['a list where a union of objects belongs', { auth: ['leak'] }, { auth: '***' }],
    ['a number where a union of objects belongs', { auth: 7 }, { auth: '***' }],
    ['text where a record belongs', { headers: 'leak' }, { headers: '***' }],
    ['a list where text belongs', { url: ['leak'] }, { url: '***' }],
    ['a list item of the wrong type', { codes: ['a', { k: 'leak' }] }, { codes: ['a', '***'] }],
    [
      'an unknown field of a union of text and object',
      { body: { x: 'leak' } },
      { body: { x: '***' } },
    ],
  ])('masks %s in strict mode only', (_what, config, masked) => {
    const spec = job('known', { url: '/a', ...config });
    expect(strict.job(spec, redactSecret).target.config).toEqual({ url: '/a', ...masked });
    expect(lenient.job(spec, redactSecret).target.config).toEqual({ url: '/a', ...config });
  });

  it('leaves valid values of every type readable in strict mode', () => {
    const config = {
      url: '/a',
      auth: { type: 'none' },
      headers: { accept: 'text/plain' },
      retries: 3,
      ratio: 0.5,
      verify: false,
      codes: ['2xx'],
      note: null,
      body: { text: 'hello' },
      payload: { anything: [1, { goes: true }] },
    };
    expect(strict.job(job('known', config), redactSecret).target.config).toEqual(config);
    const text = { ...config, body: 'hello', note: 'n', ratio: 2 };
    expect(strict.job(job('known', text), redactSecret).target.config).toEqual(text);
  });

  it('treats fields the schema does not know as secrets in strict mode, whichever branch knows them', () => {
    const spec = job('known', {
      url: '/a',
      auth: { type: 'bearer', token: 't', password: 'left behind' },
      pasword: 'typo',
    });
    expect(strict.job(spec, redactSecret).target.config).toEqual({
      url: '/a',
      auth: { type: 'bearer', token: '***', password: '***' },
      pasword: '***',
    });
  });

  it('covers connections, their endpoints and overlays of unregistered types', () => {
    const connection = ConnectionSpec.parse({
      key: 'old',
      type: 'gone',
      config: { password: 'p1' },
      endpoints: [{ key: 'e', target: { type: 'gone', config: { password: 'p2' } } }],
      overlays: [
        {
          environment: 'prod',
          config: { password: 'p3' },
          endpoints: [
            { key: 'e', config: { password: 'p4' } },
            { key: 'missing', config: { password: 'p5' } },
          ],
        },
      ],
    });
    expect(JSON.stringify(strict.connection(connection, redactSecret))).not.toMatch(/p[1-5]/);
  });
});
