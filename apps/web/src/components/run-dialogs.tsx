import { Box, List, Stack, Text } from '@mantine/core';

import type { RunDto } from '../lib/api';
import {
  type InboxSelection,
  MAX_RUNS_PER_ACTION,
  replayConsequence,
  selectedRunCount,
} from '../lib/failure-inbox';
import { countOf, dateTime } from '../lib/format';
import { errorText, failureLabel, lastResult } from '../lib/run-result';
import { STATUS } from '../lib/status';
import { confirmAction } from './confirm';

const LIST_MAX_HEIGHT = 260;

const runSummary = (run: RunDto): string => {
  const error = errorText(lastResult(run)?.error);
  const when = dateTime(run.scheduledAt);

  return `${when} · ${error === '' ? STATUS[run.status].label : error}`;
};

function SelectionSummary({ selection }: { selection: InboxSelection }) {
  return (
    <Box
      component="section"
      tabIndex={0}
      aria-label="Selected runs"
      sx={{ maxHeight: LIST_MAX_HEIGHT, overflow: 'auto', overflowWrap: 'anywhere' }}
    >
      <List size="sm" spacing={6} pr="xs">
        {[...selection.groups.values()].map((group) => (
          <List.Item key={group.key}>
            <Text size="sm" weight={600} component="span">
              {group.jobName}
            </Text>
            : {group.count === 1 ? '1 run' : `all ${countOf(group.count, 'run')}`},{' '}
            {failureLabel(group)}
          </List.Item>
        ))}
        {[...selection.runs.values()].map(({ run }) => (
          <List.Item key={run.id}>
            <Text size="sm" weight={600} component="span">
              {run.jobName}
            </Text>
            : {runSummary(run)}
          </List.Item>
        ))}
      </List>
    </Box>
  );
}

function SelectionMessage({
  selection,
  consequence,
}: {
  selection: InboxSelection;
  consequence: string;
}) {
  const count = selectedRunCount(selection);

  return (
    <Stack spacing="sm">
      <SelectionSummary selection={selection} />
      {count > MAX_RUNS_PER_ACTION && (
        <Text size="sm" weight={600}>
          One action covers at most {MAX_RUNS_PER_ACTION.toLocaleString()} runs, so the oldest{' '}
          {(count - MAX_RUNS_PER_ACTION).toLocaleString()} are left out.
        </Text>
      )}
      <Text size="sm" color="dimmed">
        {consequence}
      </Text>
    </Stack>
  );
}

const affected = (selection: InboxSelection): string =>
  countOf(Math.min(selectedRunCount(selection), MAX_RUNS_PER_ACTION), 'run');

export function confirmReplaySelection(
  selection: InboxSelection,
  onConfirm: () => unknown,
): Promise<void> {
  const samples = [
    ...[...selection.groups.values()].map((group) => group.latest),
    ...[...selection.runs.values()].map((pick) => pick.run),
  ];

  return confirmAction({
    title: `Replay ${affected(selection)}?`,
    message: (
      <SelectionMessage
        selection={selection}
        consequence={`${replayConsequence(samples, selectedRunCount(selection))} The failed runs stay in this inbox until you dismiss them.`}
      />
    ),
    confirmLabel: `Replay ${affected(selection)}`,
    danger: false,
    onConfirm,
  });
}

export function confirmDismissSelection(
  selection: InboxSelection,
  onConfirm: () => unknown,
): Promise<void> {
  return confirmAction({
    title: `Dismiss ${affected(selection)}?`,
    message: (
      <SelectionMessage
        selection={selection}
        consequence="They leave this inbox and can’t be brought back here. Their history stays in All runs."
      />
    ),
    confirmLabel: `Dismiss ${affected(selection)}`,
    onConfirm,
  });
}

export function confirmReplayRun(run: RunDto, onConfirm: () => unknown): Promise<void> {
  return confirmAction({
    title: `Replay this run of ${run.jobName}?`,
    message: (
      <Stack spacing="sm">
        <Text size="sm">{runSummary(run)}</Text>
        <Text size="sm" color="dimmed">
          {replayConsequence([run])}
        </Text>
      </Stack>
    ),
    confirmLabel: 'Replay run',
    danger: false,
    onConfirm,
  });
}
