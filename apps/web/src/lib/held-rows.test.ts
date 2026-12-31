import { describe, expect, it } from 'vitest';

import { heldRows, holdRows } from './held-rows';

const row = (id: string, version = 1) => ({ id, version });
const rows = (...ids: string[]) => ids.map((id) => row(id));

describe('heldRows', () => {
  it('shows live rows while nothing is held', () => {
    expect(heldRows(null, rows('b', 'a'))).toEqual({ shown: rows('b', 'a'), incoming: 0 });
  });

  it('never keeps a table empty that was held before its rows loaded', () => {
    expect(heldRows([], rows('b', 'a'))).toEqual({ shown: rows('b', 'a'), incoming: 0 });
  });

  it('keeps held rows in place with their latest data and counts new ones', () => {
    const live = [row('c'), row('b', 2), row('a')];

    expect(heldRows(rows('b', 'a'), live)).toEqual({
      shown: [row('b', 2), row('a')],
      incoming: 1,
    });
  });

  it('drops held rows that are gone', () => {
    expect(heldRows(rows('b', 'a'), rows('a')).shown).toEqual(rows('a'));
  });

  it('shows live rows once every held row is gone', () => {
    expect(heldRows(rows('b', 'a'), rows('z'))).toEqual({ shown: rows('z'), incoming: 0 });
    expect(heldRows(rows('b', 'a'), [])).toEqual({ shown: [], incoming: 0 });
  });
});

describe('holdRows', () => {
  it('holds nothing without rows', () => {
    expect(holdRows(null, [])).toBeNull();
    expect(holdRows(rows('a'), [])).toBeNull();
  });

  it('returns the same held rows while any of them is present', () => {
    const held = rows('b', 'a');

    expect(holdRows(held, rows('c', 'a'))).toBe(held);
  });

  it('replaces an empty or fully stale hold with the live rows', () => {
    const live = rows('z');

    expect(holdRows([], live)).toBe(live);
    expect(holdRows(rows('a'), live)).toBe(live);
  });
});
