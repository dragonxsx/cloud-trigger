import { describe, expect, it } from 'vitest';

import { lowestAuditEntryId, newAuditEntryId } from './audit.js';

describe('audit entry ids', () => {
  const at = new Date('2026-03-01T00:00:00.000Z');

  it('sort by time, then by sequence', () => {
    const later = new Date(at.getTime() + 1);
    const ids = [newAuditEntryId(at, 0), newAuditEntryId(at, 1), newAuditEntryId(later, 0)];
    expect(ids.toSorted()).toEqual(ids);
  });

  it('are bounded below by the lowest id of their millisecond', () => {
    expect(lowestAuditEntryId(at) <= newAuditEntryId(at, 0)).toBe(true);
    expect(lowestAuditEntryId(new Date(at.getTime() + 1)) > newAuditEntryId(at, 2 ** 32 - 1)).toBe(
      true,
    );
    expect(() => lowestAuditEntryId(new Date(-5))).not.toThrow();
  });
});
