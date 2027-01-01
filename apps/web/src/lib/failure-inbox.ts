import type { ApiClient, RunDto } from './api';
import { countOf } from './format';

export type FailurePageDto = Awaited<ReturnType<ApiClient['runs']['failures']>>;
type RunSelectionInput = Parameters<ApiClient['runs']['replayMany']>[0];

export interface FailureGroup extends Readonly<FailurePageDto['items'][number]> {
  readonly key: string;
  readonly finishedTo: string;
}

interface PickedRun {
  readonly run: RunDto;
  readonly groupKey: string;
}

export interface InboxSelection {
  readonly groups: ReadonlyMap<string, FailureGroup>;
  readonly runs: ReadonlyMap<string, PickedRun>;
}

export const MAX_PICKED_RUNS = 100;
export const MAX_RUNS_PER_ACTION = 1_000;

export const EMPTY_SELECTION: InboxSelection = { groups: new Map(), runs: new Map() };

const coverUntil = (asOf: string, latest: RunDto): string => {
  const finishedAt = 'finishedAt' in latest ? Date.parse(latest.finishedAt) : 0;

  return new Date(Math.max(Date.parse(asOf), finishedAt + 1)).toISOString();
};

export const failureGroups = (page: FailurePageDto): readonly FailureGroup[] =>
  page.items.map((item) => ({
    ...item,
    key: `${item.jobId}:${item.failureKey}`,
    finishedTo: coverUntil(page.asOf, item.latest),
  }));

export const groupsWithNews = (
  held: readonly FailureGroup[] | null,
  live: readonly FailureGroup[],
): number => {
  if (held === null) {
    return 0;
  }
  const seen = new Map(held.map((group) => [group.key, group.latest.id]));
  const heldSince = Math.min(...held.map((group) => Date.parse(group.finishedTo)));

  return live.filter(
    ({ key, latest }) =>
      seen.get(key) !== latest.id &&
      'finishedAt' in latest &&
      Date.parse(latest.finishedAt) >= heldSince,
  ).length;
};

export const isEmptySelection = ({ groups, runs }: InboxSelection): boolean =>
  groups.size + runs.size === 0;

export const pickedIn = (selection: InboxSelection, groupKey: string): ReadonlySet<string> =>
  new Set(
    [...selection.runs].filter(([, pick]) => pick.groupKey === groupKey).map(([runId]) => runId),
  );

export const selectGroups = (
  selection: InboxSelection,
  groups: readonly FailureGroup[],
  selected: boolean,
): InboxSelection => {
  const keys = new Set(groups.map((group) => group.key));
  const kept = [...selection.groups].filter(([key]) => !keys.has(key));

  return {
    groups: new Map(
      selected ? [...kept, ...groups.map((group) => [group.key, group] as const)] : kept,
    ),
    runs: new Map([...selection.runs].filter(([, pick]) => !keys.has(pick.groupKey))),
  };
};

export const pickRuns = (
  selection: InboxSelection,
  groupKey: string,
  shown: readonly RunDto[],
  selectedIds: ReadonlySet<string>,
): InboxSelection => ({
  groups: selection.groups,
  runs: new Map([
    ...[...selection.runs].filter(
      ([runId, pick]) => pick.groupKey !== groupKey || selectedIds.has(runId),
    ),
    ...shown
      .filter((run) => selectedIds.has(run.id))
      .map((run) => [run.id, { run, groupKey }] as const),
  ]),
});

export const selectedRunCount = ({ groups, runs }: InboxSelection): number =>
  [...groups.values()].reduce((sum, group) => sum + group.count, runs.size);

export const selectionInput = ({ groups, runs }: InboxSelection): RunSelectionInput => ({
  ids: [...runs.keys()],
  groups: [...groups.values()].map(({ jobId, failureKey, finishedTo }) => ({
    jobId,
    failureKey,
    finishedTo,
  })),
});

export const selectionStatus = (selection: InboxSelection, news: number): string => {
  if (isEmptySelection(selection)) {
    return news > 0
      ? `New failures in ${countOf(news, 'group')}.`
      : 'Select whole groups, or open one to pick single runs.';
  }
  if (selection.runs.size > MAX_PICKED_RUNS) {
    return `Pick at most ${String(MAX_PICKED_RUNS)} single runs at a time, or select the whole group.`;
  }
  const selected = `${countOf(selectedRunCount(selection), 'run')} selected.`;

  return news > 0
    ? `${selected} New failures in ${countOf(news, 'group')} wait until you clear the selection.`
    : `${selected} New failures wait until you clear the selection.`;
};

export const dismissedMessage = (acknowledged: number, remaining: number): string => {
  const done = `${countOf(acknowledged, 'run')} dismissed.`;

  return remaining > 0
    ? `${done} ${countOf(remaining, 'older run')} left over: one action covers at most ${MAX_RUNS_PER_ACTION.toLocaleString()} runs. Dismiss again to continue.`
    : `${done} History stays in All runs until retention removes it.`;
};

export const replayedMessage = (queued: number, remaining: number): string => {
  const done = `${countOf(queued, 'replay')} queued.`;

  return remaining > 0
    ? `${done} ${countOf(remaining, 'older run')} not replayed: one action covers at most ${MAX_RUNS_PER_ACTION.toLocaleString()} runs, and replaying the group again would repeat the newest ones.`
    : done;
};

const replaySource = (runs: readonly RunDto[], article: 'the' | 'any'): string => {
  const sources = [
    runs.some((run) => run.event !== null) ? 'event' : undefined,
    runs.some((run) => run.parent !== null) ? 'upstream output' : undefined,
  ].filter((source) => source !== undefined);

  return sources.length === 0 ? '' : ` and ${article} original ${sources.join(' or ')}`;
};

export const replayConsequence = (runs: readonly RunDto[], count = runs.length): string => {
  const queued =
    count === 1
      ? `A new run is queued with the job’s current settings${replaySource(runs, 'the')}. It calls the target again.`
      : `A new run is queued for each one, with its job’s current settings${replaySource(runs, 'any')}. Each calls its target again.`;

  return runs.some((run) => run.workflow !== null)
    ? `${queued} Replaying a workflow step doesn’t resume its workflow.`
    : queued;
};
