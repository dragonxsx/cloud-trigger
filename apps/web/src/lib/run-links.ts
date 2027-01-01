import type { CrudFilter } from '@refinedev/core';

import type { RunStatusDto } from './api';
import { UrlDate } from './url-filters';

const FAILURE_STATUSES: readonly RunStatusDto[] = ['failed', 'timed_out'];

export const FinishedFromValue = UrlDate.nullable().catch(null);

const finishedSince = (from: string): CrudFilter => ({
  field: 'finishedFrom',
  operator: 'eq',
  value: from,
});

export const lateRunFilters = (from: string): CrudFilter[] => [
  { field: 'late', operator: 'eq', value: true },
  finishedSince(from),
];

export const failedRunFilters = (from: string): CrudFilter[] => [
  { field: 'status', operator: 'in', value: [...FAILURE_STATUSES] },
  finishedSince(from),
];

export const errorRunFilters = (
  error: { readonly jobId: string; readonly errorCode: string },
  from: string,
): CrudFilter[] => [
  { field: 'jobId', operator: 'eq', value: error.jobId },
  { field: 'errorCode', operator: 'eq', value: error.errorCode },
  finishedSince(from),
];
