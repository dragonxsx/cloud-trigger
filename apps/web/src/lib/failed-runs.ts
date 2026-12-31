import type { ApiClient } from './api';

type RunListInput = NonNullable<Parameters<ApiClient['runs']['list']>[0]>;

export const FAILED_RUNS_RESOURCE = 'failed-runs';
export const FAILED_INBOX_PATH = '/runs/failed';

export const FAILED_COUNT_INPUT = {
  status: ['failed', 'timed_out'],
  acknowledged: false,
  limit: 1,
} satisfies RunListInput;

const COUNT_CAP = 99;

export interface TriageBadge {
  readonly short: string;
  readonly full: string;
}

export const triageBadge = (count: number | undefined): TriageBadge | undefined =>
  count === undefined || count <= 0
    ? undefined
    : {
        short: count > COUNT_CAP ? `${String(COUNT_CAP)}+` : String(count),
        full: `${count.toLocaleString()} to triage`,
      };
