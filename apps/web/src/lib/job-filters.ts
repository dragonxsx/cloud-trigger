import { JobStateFilter } from '@cloud-trigger/core';
import { type CrudFilter, getDefaultFilter } from '@refinedev/core';
import { z } from 'zod';

import { UrlBoolean } from './url-filters';

const SearchValue = z.string().catch('');
const TextValue = z.string().min(1).nullable().catch(null);
const StateValue = JobStateFilter.nullable().catch(null);
const FlagValue = UrlBoolean.catch(false);

export interface JobListFilters {
  readonly search: string;
  readonly environment: string | null;
  readonly state: JobStateFilter | null;
  readonly groupId: string | null;
  readonly tag: string | null;
  readonly failing: boolean;
  readonly late: boolean;
}

export const jobListFilters = (filters: CrudFilter[]): JobListFilters => ({
  search: SearchValue.parse(getDefaultFilter('search', filters, 'contains')),
  environment: TextValue.parse(getDefaultFilter('environment', filters)),
  state: StateValue.parse(getDefaultFilter('state', filters)),
  groupId: TextValue.parse(getDefaultFilter('groupId', filters)),
  tag: TextValue.parse(getDefaultFilter('tag', filters)),
  failing: FlagValue.parse(getDefaultFilter('failing', filters)),
  late: FlagValue.parse(getDefaultFilter('slaBreached', filters)),
});

export const hasJobFilters = (applied: JobListFilters): boolean =>
  Object.values(applied).some(Boolean);

export const withSelected = (
  options: readonly { readonly value: string; readonly label: string }[],
  selected: string | null,
): { value: string; label: string }[] =>
  selected === null || options.some((option) => option.value === selected)
    ? [...options]
    : [...options, { value: selected, label: selected }];
