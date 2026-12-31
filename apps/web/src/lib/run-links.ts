import type { CrudFilter } from '@refinedev/core';

import type { RunStatusDto } from './api';
import { UrlDate } from './url-filters';

const FAILURE_STATUSES: readonly RunStatusDto[] = ['failed', 'timed_out'];
const CANCELLED_CODE = 'cancelled';

export const FinishedFromValue = UrlDate.nullable().catch(null);

const finishedSince = (from: string): CrudFilter => ({
  field: 'finishedFrom',
  operator: 'eq',
  value: from,
});

const withStatuses = (statuses: readonly RunStatusDto[]): CrudFilter => ({
  field: 'status',
  operator: 'in',
  value: [...statuses],
});

export const lateRunFilters = (from: string): CrudFilter[] => [
  { field: 'late', operator: 'eq', value: true },
  finishedSince(from),
];

export const failedRunFilters = (from: string): CrudFilter[] => [
  withStatuses(FAILURE_STATUSES),
  finishedSince(from),
];

export const errorRunFilters = (
  error: { readonly jobId: string; readonly errorCode: string },
  from: string,
): CrudFilter[] => [
  { field: 'jobId', operator: 'eq', value: error.jobId },
  withStatuses(error.errorCode === CANCELLED_CODE ? ['cancelled'] : FAILURE_STATUSES),
  finishedSince(from),
];
