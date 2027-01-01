import { describe, expect, it } from 'vitest';

import { FinishedFromValue, errorRunFilters, failedRunFilters, lateRunFilters } from './run-links';

const FROM = '2026-12-30T10:25:00.000Z';
const since = { field: 'finishedFrom', operator: 'eq', value: FROM };

describe('dashboard run links', () => {
  it('limits late runs to the period', () => {
    expect(lateRunFilters(FROM)).toEqual([{ field: 'late', operator: 'eq', value: true }, since]);
  });

  it('limits failures to the period', () => {
    expect(failedRunFilters(FROM)).toEqual([
      { field: 'status', operator: 'in', value: ['failed', 'timed_out'] },
      since,
    ]);
  });

  it('links an error to the runs of its job with that error', () => {
    expect(errorRunFilters({ jobId: 'job_1', errorCode: 'ECONNREFUSED' }, FROM)).toEqual([
      { field: 'jobId', operator: 'eq', value: 'job_1' },
      { field: 'errorCode', operator: 'eq', value: 'ECONNREFUSED' },
      since,
    ]);
  });
});

describe('FinishedFromValue', () => {
  it('accepts an ISO time and drops anything else', () => {
    expect(FinishedFromValue.parse(FROM)).toBe(FROM);
    expect(FinishedFromValue.parse('yesterday')).toBeNull();
    expect(FinishedFromValue.parse(undefined)).toBeNull();
  });
});
