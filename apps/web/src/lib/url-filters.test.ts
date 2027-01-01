import { describe, expect, it } from 'vitest';

import { UrlBoolean, UrlDate } from './url-filters';

describe('filter values read from the URL', () => {
  it('reads booleans that the URL turned into text', () => {
    expect([true, false, 'true', 'false'].map((value) => UrlBoolean.parse(value))).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(UrlBoolean.safeParse('yes').success).toBe(false);
  });

  it('accepts only complete dates with a zone', () => {
    expect(UrlDate.parse('2026-03-01T00:00:00.000Z')).toBe('2026-03-01T00:00:00.000Z');
    expect(UrlDate.parse('2026-03-01T00:00:00+02:00')).toBe('2026-03-01T00:00:00+02:00');
    expect(UrlDate.safeParse('2026-03-01').success).toBe(false);
    expect(UrlDate.safeParse('soon').success).toBe(false);
  });
});
