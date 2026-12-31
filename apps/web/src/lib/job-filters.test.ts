import type { CrudFilter } from '@refinedev/core';
import { describe, expect, it } from 'vitest';

import { hasJobFilters, jobListFilters, withSelected } from './job-filters';

const NONE = {
  search: '',
  environment: null,
  state: null,
  groupId: null,
  tag: null,
  failing: false,
  late: false,
};

const equals = (field: string, value: unknown): CrudFilter => ({ field, operator: 'eq', value });

describe('jobListFilters', () => {
  it('reads nothing from an empty list or from the hidden-steps filter', () => {
    expect(jobListFilters([])).toEqual(NONE);
    expect(jobListFilters([equals('inWorkflow', false)])).toEqual(NONE);
    expect(hasJobFilters(NONE)).toBe(false);
  });

  it('reads filters restored from the URL', () => {
    const applied = jobListFilters([
      { field: 'search', operator: 'contains', value: 'ledger' },
      equals('environment', 'production'),
      equals('state', 'paused'),
      equals('groupId', 'g1'),
      equals('tag', 'billing'),
      equals('failing', 'true'),
      equals('slaBreached', 'true'),
    ]);
    expect(applied).toEqual({
      search: 'ledger',
      environment: 'production',
      state: 'paused',
      groupId: 'g1',
      tag: 'billing',
      failing: true,
      late: true,
    });
    expect(hasJobFilters(applied)).toBe(true);
  });

  it('ignores values the list does not offer', () => {
    expect(
      jobListFilters([equals('state', 'asleep'), equals('failing', 'maybe'), equals('tag', ['a'])]),
    ).toEqual(NONE);
  });
});

describe('withSelected', () => {
  const options = [{ value: 'a', label: 'Alpha' }];

  it('keeps a selected value that is no longer offered', () => {
    expect(withSelected(options, 'b')).toEqual([...options, { value: 'b', label: 'b' }]);
    expect(withSelected(options, 'a')).toEqual(options);
    expect(withSelected(options, null)).toEqual(options);
  });
});
