import { describe, expect, it } from 'vitest';

import { staleErrorPaths } from './stale-errors';

const job = (url: string, extra: Record<string, unknown> = {}) => ({
  name: 'Sync',
  target: { type: 'http', config: { url, method: 'POST' }, ...extra },
});

const overlay = (baseUrl: string) => ({
  overlays: [{ environment: 'prod', config: { baseUrl }, endpoints: [] }],
});

describe('staleErrorPaths', () => {
  it('returns nothing while the values are unchanged', () => {
    expect(staleErrorPaths({ 'target.config.url': 'bad' }, job('ftp://x'), job('ftp://x'))).toEqual(
      [],
    );
  });

  it('drops the error of a value replaced through its parent and keeps the others', () => {
    expect(
      staleErrorPaths(
        { 'target.config.url': 'bad', 'target.config.method': 'bad', name: 'taken' },
        job('ftp://x'),
        job('https://x'),
      ),
    ).toEqual(['target.config.url']);
  });

  it('drops config errors when the provider type changes even if both values are missing', () => {
    const before = { trigger: { type: 'once', config: {} } };
    const after = { trigger: { type: 'after_job', config: {} } };

    expect(staleErrorPaths({ 'trigger.config.at': 'Required' }, before, after)).toEqual([
      'trigger.config.at',
    ]);
  });

  it('drops errors of a union branch when its discriminator changes', () => {
    const before = { config: { auth: { type: 'bearer' } } };
    const after = { config: { auth: { type: 'basic' } } };

    expect(staleErrorPaths({ 'config.auth.token': 'Required' }, before, after)).toEqual([
      'config.auth.token',
    ]);
  });

  it('drops config errors when the connection changes', () => {
    expect(
      staleErrorPaths(
        { 'target.config.url': 'bad' },
        job('/x'),
        job('/x', { connection: { key: 'billing' } }),
      ),
    ).toEqual(['target.config.url']);
  });

  it('keeps errors outside the config when the type changes', () => {
    const before = { trigger: { type: 'cron', config: {}, jitterMs: -1 } };
    const after = { trigger: { type: 'once', config: {}, jitterMs: -1 } };

    expect(staleErrorPaths({ 'trigger.jitterMs': 'bad' }, before, after)).toEqual([]);
  });

  it('drops errors of removed and shifted rows', () => {
    const before = { notifications: [{ on: ['late'] }, { on: [] }] };
    const after = { notifications: [{ on: [] }] };

    expect(
      staleErrorPaths({ 'notifications.0.on': 'bad', 'notifications.1.on': 'bad' }, before, after),
    ).toEqual(['notifications.0.on', 'notifications.1.on']);
  });

  it('follows overlay paths', () => {
    expect(
      staleErrorPaths(
        { 'overlays.0.config.baseUrl': 'bad', 'overlays.0.environment': 'unknown' },
        overlay('x'),
        overlay('https://x'),
      ),
    ).toEqual(['overlays.0.config.baseUrl']);
  });
});
