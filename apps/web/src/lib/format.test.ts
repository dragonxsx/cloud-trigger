import { describe, expect, it } from 'vitest';

import { endOfInputMinute, fromInputDateTime, toInputDateTime } from './format';

describe('date-time inputs', () => {
  it('ends a range at the last millisecond of the picked minute', () => {
    const start = fromInputDateTime('2026-03-01T14:30');
    const end = endOfInputMinute('2026-03-01T14:30');
    expect(Date.parse(end ?? '') - Date.parse(start ?? '')).toBe(59_999);
    expect(toInputDateTime(end ?? null)).toBe('2026-03-01T14:30');
    expect(endOfInputMinute('')).toBeUndefined();
  });
});
