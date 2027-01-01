import { describe, expect, it } from 'vitest';

import {
  approvalDeadline,
  endOfInputMinute,
  fromInputDateTime,
  fromNow,
  timeAgo,
  toInputDateTime,
} from './format';

describe('date-time inputs', () => {
  it('ends a range at the last millisecond of the picked minute', () => {
    const start = fromInputDateTime('2026-03-01T14:30');
    const end = endOfInputMinute('2026-03-01T14:30');
    expect(Date.parse(end ?? '') - Date.parse(start ?? '')).toBe(59_999);
    expect(toInputDateTime(end ?? null)).toBe('2026-03-01T14:30');
    expect(endOfInputMinute('')).toBeUndefined();
  });
});

describe('relative times', () => {
  const now = Date.parse('2026-03-01T10:00:00.000Z');
  const at = (seconds: number) => new Date(now + seconds * 1_000).toISOString();

  it('reads against the given clock, so an upcoming time never reads as past', () => {
    expect(fromNow(at(1), now)).toBe('in a few seconds');
    expect(fromNow(at(300), now)).toBe('in 5 minutes');
    expect(fromNow(at(-300), now)).toBe('5 minutes ago');
    expect(fromNow(null, now)).toBe('—');
  });

  it('reads a past time as past even when the clock lags a little', () => {
    expect(timeAgo(at(4), now)).toBe('a few seconds ago');
    expect(timeAgo(at(-60), now)).toBe('a minute ago');
    expect(timeAgo(at(300), now)).toBe('in 5 minutes');
  });

  it('says when an approval deadline has passed', () => {
    expect(approvalDeadline(at(300), now)).toBe('Fails in 5 minutes if nobody decides');
    expect(approvalDeadline(at(-1), now)).toContain('deadline has passed');
  });
});
