import { AuditAction } from '@cloud-trigger/core';
import { describe, expect, it } from 'vitest';

import { ACTION_OPTIONS, actionLabel, formatValue, resourcePath, resourceTitle } from './audit';

describe('audit labels', () => {
  it('names every action and falls back to the raw name of a retired one', () => {
    expect(ACTION_OPTIONS).toHaveLength(AuditAction.options.length);
    expect(ACTION_OPTIONS.filter((option) => option.group === 'Other')).toEqual([]);
    expect(actionLabel('job.update')).toBe('Edit job');
    expect(actionLabel('job.renamed_long_ago')).toBe('job.renamed_long_ago');
  });

  it('links to resources that have a page and still exist', () => {
    const job = { type: 'job' as const, id: 'j1', name: 'nightly' };
    expect(resourcePath({ action: 'job.update', resource: job })).toBe('/jobs/show/j1');
    expect(resourcePath({ action: 'job.delete', resource: job })).toBeUndefined();
    expect(resourcePath({ action: 'job.import', resource: { ...job, id: null } })).toBeUndefined();
    expect(
      resourcePath({ action: 'user.update', resource: { type: 'user', id: 'u', name: 'ada' } }),
    ).toBeUndefined();
  });

  it('titles a resource by name, then id', () => {
    expect(resourceTitle({ type: 'connection', id: 'vault', name: '' })).toBe('vault');
    expect(resourceTitle({ type: 'user', id: null, name: null })).toBe('Unknown account');
    expect(resourceTitle({ type: 'auth_settings', id: null, name: null })).toBeUndefined();
  });

  it('prints text as is and everything else as JSON', () => {
    expect([formatValue('a'), formatValue(null), formatValue(false)]).toEqual([
      'a',
      'null',
      'false',
    ]);
  });
});
