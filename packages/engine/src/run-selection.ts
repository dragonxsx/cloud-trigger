import type { JobId, RunId, RunRepository } from '@cloud-trigger/core';

export const MAX_BULK_RUNS = 1_000;
const PAGE_SIZE = 100;

export interface FailureGroupSelection {
  readonly jobId: JobId;
  readonly failureKey: string;
  readonly finishedTo: Date;
}

export interface RunSelection {
  readonly ids?: readonly RunId[] | undefined;
  readonly groups?: readonly FailureGroupSelection[] | undefined;
}

export interface SelectedRuns {
  readonly ids: readonly RunId[];
  readonly remaining: number;
}

export const distinctGroups = (
  groups: readonly FailureGroupSelection[],
): readonly FailureGroupSelection[] => {
  const byKey = new Map<string, FailureGroupSelection>();
  for (const group of groups) {
    const key = `${group.jobId}:${group.failureKey}`;
    const known = byKey.get(key);
    if (known === undefined || known.finishedTo.getTime() < group.finishedTo.getTime()) {
      byKey.set(key, group);
    }
  }

  return [...byKey.values()];
};

export async function selectRuns(
  runs: Pick<RunRepository, 'list'>,
  selection: RunSelection,
): Promise<SelectedRuns> {
  const chosen = new Set<RunId>(selection.ids);
  let remaining = 0;
  for (const group of distinctGroups(selection.groups ?? [])) {
    const query = { ...group, acknowledged: false, limit: PAGE_SIZE };
    let page = await runs.list(query);
    let missing = page.total;
    for (;;) {
      for (const { id } of page.items) {
        if (chosen.has(id) || chosen.size < MAX_BULK_RUNS) {
          chosen.add(id);
          missing--;
        }
      }
      if (page.nextCursor === null || chosen.size >= MAX_BULK_RUNS) {
        break;
      }
      page = await runs.list({ ...query, cursor: page.nextCursor });
    }
    remaining += Math.max(0, missing);
  }

  return { ids: [...chosen], remaining };
}
