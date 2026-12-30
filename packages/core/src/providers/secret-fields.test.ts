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
