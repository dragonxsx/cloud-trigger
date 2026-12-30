import { describe, expect, it } from 'vitest';

import { MAX_AUDIT_CHANGES, MAX_AUDIT_VALUE_LENGTH, auditChanges } from './audit-diff.js';

const endpoint = (key: string, url: string) => ({ key, target: { config: { url } } });

const isSecret = (value: unknown) => typeof value === 'string' && value.startsWith('S:');

describe('auditChanges', () => {
  it('lists changed leaves with their values and skips unchanged ones', () => {
    expect(
      auditChanges(
        { name: 'a', policy: { retry: { maxAttempts: 1 } }, tags: ['x'], groupId: null },
        { name: 'a', policy: { retry: { maxAttempts: 3 } }, tags: ['x', 'y'], groupId: 'g' },
      ),
    ).toEqual({
      changes: [
        { path: 'policy.retry.maxAttempts', before: 1, after: 3 },
        { path: 'tags', before: ['x'], after: ['x', 'y'] },
        { path: 'groupId', before: null, after: 'g' },
      ],
      changesTruncated: false,
    });
  });

  it('treats a missing side as empty and an undefined field as missing', () => {
    expect(auditChanges(undefined, { name: 'a', group: undefined }).changes).toEqual([
      { path: 'name', after: 'a' },
    ]);
    expect(auditChanges({ config: { url: '/x' } }, undefined).changes).toEqual([
      { path: 'config.url', before: '/x' },
    ]);
    expect(auditChanges({ a: undefined }, {}).changes).toEqual([]);
  });

  it('matches array items by key, so removing or reordering one reports only that', () => {
    const [a, b, c] = [endpoint('a', '/a'), endpoint('b', '/b'), endpoint('c', '/c')];
    expect(auditChanges({ endpoints: [a, b, c] }, { endpoints: [c, b] }).changes).toEqual([
      { path: 'endpoints.a.key', before: 'a' },
      { path: 'endpoints.a.target.config.url', before: '/a' },
    ]);
    expect(
      auditChanges(
        { edges: [{ from: 'a', to: 'b', on: 'any' }] },
        { edges: [{ from: 'a', to: 'b', on: 'failed' }] },
      ).changes,
    ).toEqual([{ path: 'edges.a->b.on', before: 'any', after: 'failed' }]);
  });

  it('falls back to positions when keys repeat', () => {
    expect(
      auditChanges(
        {
          headers: [
            { key: 'x', value: 1 },
            { key: 'x', value: 2 },
          ],
        },
        {
          headers: [
            { key: 'x', value: 1 },
            { key: 'x', value: 3 },
          ],
        },
      ).changes,
    ).toEqual([{ path: 'headers.1.value', before: 2, after: 3 }]);
  });

  it('masks secrets inside added, removed and retyped values', () => {
    const { changes } = auditChanges(
      { auth: { token: 'S:1' }, header: 'plain', list: ['S:1'], gone: { deep: 'S:1' } },
      { auth: { token: 'S:2' }, header: { value: 'S:3' }, list: ['S:2'], gone: null },
      isSecret,
    );
    expect(changes).toEqual([
      { path: 'auth.token', before: '***', after: '***' },
      { path: 'header', before: 'plain', after: { value: '***' } },
      { path: 'list', before: ['***'], after: ['***'] },
      { path: 'gone', before: { deep: '***' }, after: null },
    ]);
  });

  it('caps long values and long lists of changes, and says so', () => {
    const long = auditChanges({}, { text: 'x'.repeat(MAX_AUDIT_VALUE_LENGTH + 1) });
    expect(long.changesTruncated).toBe(true);
    expect(String(long.changes[0]?.after)).toHaveLength(MAX_AUDIT_VALUE_LENGTH);
    const emoji = auditChanges({}, { text: `${'x'.repeat(MAX_AUDIT_VALUE_LENGTH - 2)}🚀 and on` });
    expect(String(emoji.changes[0]?.after).isWellFormed()).toBe(true);
    const deep = auditChanges({}, { ['k'.repeat(10_000)]: { a: 1, b: 2 } });
    expect(deep.changes.map((change) => change.path.length)).toEqual([500, 500]);
    expect(deep.changesTruncated).toBe(true);
    const many = auditChanges(
      {},
      Object.fromEntries(Array.from({ length: MAX_AUDIT_CHANGES + 1 }, (_, i) => [`f${i}`, i])),
    );
    expect(many.changes).toHaveLength(MAX_AUDIT_CHANGES);
    expect(many.changesTruncated).toBe(true);
  });
});
