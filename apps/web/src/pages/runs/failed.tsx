import {
  ActionIcon,
  Alert,
  Anchor,
  Box,
  Button,
  Checkbox,
  Group,
  Pagination,
  Skeleton,
  Stack,
  Table,
  Text,
} from '@mantine/core';
import { useId } from '@mantine/hooks';
import { showNotification } from '@mantine/notifications';
import {
  CanAccess,
  useCan,
  useInvalidate,
  useNotification,
  useSubscription,
} from '@refinedev/core';
import { IconChecks, IconChevronDown, IconChevronRight, IconRepeat } from '@tabler/icons-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type MouseEvent, useRef, useState } from 'react';
import { Link } from 'react-router';

import { LoadError } from '../../components/PageState';
import { confirmDismissSelection, confirmReplaySelection } from '../../components/run-dialogs';
import { RunsTable } from '../../components/RunsTable';
import { TableScroll } from '../../components/TableScroll';
import { TimeAgo } from '../../components/TimeAgo';
import { useHold } from '../../components/useHold';
import { client, orpc } from '../../lib/api';
import { notifyError } from '../../lib/errors';
import {
  EMPTY_SELECTION,
  type FailureGroup,
  type InboxSelection,
  MAX_PICKED_RUNS,
  dismissedMessage,
  failureGroups,
  groupsWithNews,
  isEmptySelection,
  pickRuns,
  pickedIn,
  replayedMessage,
  selectGroups,
  selectionInput,
  selectionStatus,
} from '../../lib/failure-inbox';
import { countOf } from '../../lib/format';
import { errorText, failureLabel, lastResult } from '../../lib/run-result';

const GROUPS_PER_PAGE = 50;
const RUNS_PER_PAGE = 25;
const SKELETON_ROWS = 5;
const REFRESH_MS = 60_000;
const STATUS_LINE_HEIGHT = 44;
const NOT_EXPANDING = 'a, button, input, label';

const NO_GROUPS: readonly FailureGroup[] = [];

function useFailureGroups(page: number) {
  const queryClient = useQueryClient();
  useSubscription({
    channel: 'resources/runs',
    types: ['*'],
    onLiveEvent: () =>
      void queryClient.invalidateQueries({ queryKey: orpc.runs.failures.key({ type: 'query' }) }),
  });

  return useQuery(
    orpc.runs.failures.queryOptions({
      input: { limit: GROUPS_PER_PAGE, offset: (page - 1) * GROUPS_PER_PAGE },
      select: (data) => ({ groups: failureGroups(data), total: data.total }),
      refetchInterval: REFRESH_MS,
    }),
  );
}

interface GroupSelection {
  readonly selection: InboxSelection;
  readonly disabled: boolean;
  readonly onChange: (selection: InboxSelection) => void;
}

function GroupRuns({
  group,
  selecting,
}: {
  group: FailureGroup;
  selecting: GroupSelection | undefined;
}) {
  const [page, setPage] = useState(1);
  const input = {
    jobId: group.jobId,
    failureKey: group.failureKey,
    acknowledged: false,
    finishedTo: group.finishedTo,
    limit: RUNS_PER_PAGE,
    offset: (page - 1) * RUNS_PER_PAGE,
  };
  const runs = useQuery({
    queryKey: [
      ...orpc.runs.list.key({ type: 'query' }),
      group.key,
      group.latest.id,
      group.count,
      page,
    ],
    queryFn: () => client.runs.list(input),
  });
  if (runs.isError) {
    return (
      <LoadError
        error={runs.error}
        what="the runs of this group"
        onRetry={() => void runs.refetch()}
      />
    );
  }
  const items = runs.data?.items ?? [];
  const pageCount = Math.ceil((runs.data?.total ?? 0) / RUNS_PER_PAGE);
  const covered = selecting?.selection.groups.has(group.key) === true;

  return (
    <Stack spacing="xs" pb="sm">
      <RunsTable
        runs={items}
        showJob={false}
        live={false}
        loading={runs.isLoading}
        skeletonRows={Math.min(group.count, RUNS_PER_PAGE)}
        empty="These runs were dismissed or removed."
        selection={
          selecting && {
            allLabel: `Select the runs shown for ${group.jobName}, ${failureLabel(group)}`,
            locked: covered || selecting.disabled,
            selected: covered
              ? new Set(items.map((run) => run.id))
              : pickedIn(selecting.selection, group.key),
            onChange: (ids) =>
              selecting.onChange(pickRuns(selecting.selection, group.key, items, ids)),
          }
        }
      />
      {pageCount > 1 && (
        <Pagination size="sm" page={page} total={pageCount} onChange={setPage} position="right" />
      )}
    </Stack>
  );
}

function GroupRows({
  group,
  columns,
  selecting,
  expanded,
  onToggle,
}: {
  group: FailureGroup;
  columns: number;
  selecting: GroupSelection | undefined;
  expanded: boolean;
  onToggle: () => void;
}) {
  const detailId = useId();
  const label = failureLabel(group);
  const message = errorText(lastResult(group.latest)?.error);
  const covered = selecting?.selection.groups.has(group.key) === true;
  const partly =
    !covered && selecting !== undefined && pickedIn(selecting.selection, group.key).size > 0;
  const onRowClick = (event: MouseEvent<HTMLTableRowElement>) => {
    const onControl = event.target instanceof Element && event.target.closest(NOT_EXPANDING);
    if (!onControl && (window.getSelection()?.toString() ?? '') === '') {
      onToggle();
    }
  };

  return (
    <>
      <tr onClick={onRowClick} style={{ cursor: 'pointer' }}>
        {selecting && (
          <td>
            <Checkbox
              aria-label={`Select all ${countOf(group.count, 'run')} of ${group.jobName}, ${label}`}
              disabled={selecting.disabled}
              checked={covered}
              indeterminate={partly}
              onChange={(event) =>
                selecting.onChange(
                  selectGroups(selecting.selection, [group], event.currentTarget.checked),
                )
              }
            />
          </td>
        )}
        <td>
          <ActionIcon
            variant="subtle"
            aria-expanded={expanded}
            aria-controls={detailId}
            aria-label={`Runs of ${group.jobName}, ${label}`}
            onClick={onToggle}
          >
            {expanded ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
          </ActionIcon>
        </td>
        <td className="ct-pin ct-pin-name">
          <Anchor component={Link} to={`/jobs/show/${group.jobId}`} size="sm" weight={600}>
            {group.jobName}
          </Anchor>
        </td>
        <td style={{ maxWidth: 420 }}>
          <Text size="sm" title={group.errorCode ?? undefined}>
            {label}
          </Text>
          {message !== '' && message !== label && (
            <Text size="sm" color="dimmed" lineClamp={1} title={message}>
              {message}
            </Text>
          )}
        </td>
        <td style={{ textAlign: 'right' }}>
          <Text size="sm">{group.count.toLocaleString()}</Text>
        </td>
        <td>
          <Anchor component={Link} to={`/runs/show/${group.latest.id}`} size="sm">
            <TimeAgo at={'finishedAt' in group.latest ? group.latest.finishedAt : null} />
          </Anchor>
        </td>
      </tr>
      <tr id={detailId} hidden={!expanded}>
        {expanded && (
          <td colSpan={columns} style={{ padding: 0 }}>
            <Box
              sx={{
                '--ct-table-bg': 'var(--ct-paper)',
                position: 'sticky',
                left: 0,
                width: '100cqw',
                background: 'var(--ct-paper)',
              }}
            >
              <GroupRuns group={group} selecting={selecting} />
            </Box>
          </td>
        )}
      </tr>
    </>
  );
}

function SkeletonRows({ columns }: { columns: number }) {
  return (
    <>
      {Array.from({ length: SKELETON_ROWS }, (_row, row) => (
        <tr key={row}>
          <td colSpan={columns}>
            <Skeleton height={20} my={6} radius="sm" />
          </td>
        </tr>
      ))}
    </>
  );
}

function GroupTable({
  groups,
  loading,
  selecting,
}: {
  groups: readonly FailureGroup[];
  loading: boolean;
  selecting: GroupSelection | undefined;
}) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (key: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(key)) {
        next.add(key);
      }

      return next;
    });
  const columns = selecting ? 6 : 5;
  const covered = groups.filter((group) => selecting?.selection.groups.has(group.key));
  const all = groups.length > 0 && covered.length === groups.length;

  return (
    <div style={{ containerType: 'inline-size' }}>
      <TableScroll label="Failed runs by job and error">
        <Table verticalSpacing="xs" className="ct-table" miw={640} aria-busy={loading}>
          <thead>
            <tr>
              {selecting && (
                <th style={{ width: 36 }}>
                  <Checkbox
                    aria-label="Select all groups on this page"
                    disabled={loading || selecting.disabled}
                    checked={all}
                    indeterminate={!all && !isEmptySelection(selecting.selection)}
                    onChange={(event) =>
                      selecting.onChange(
                        selectGroups(selecting.selection, groups, event.currentTarget.checked),
                      )
                    }
                  />
                </th>
              )}
              <th style={{ width: 44 }}>
                <span className="ct-sr-only">Runs of the group</span>
              </th>
              <th className="ct-pin ct-pin-name">Job</th>
              <th>Error</th>
              <th style={{ textAlign: 'right' }}>Runs</th>
              <th>Latest failure</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <SkeletonRows columns={columns} />
            ) : (
              groups.map((group) => (
                <GroupRows
                  key={group.key}
                  group={group}
                  columns={columns}
                  selecting={selecting}
                  expanded={expanded.has(group.key)}
                  onToggle={() => toggle(group.key)}
                />
              ))
            )}
          </tbody>
        </Table>
      </TableScroll>
    </div>
  );
}

function useInboxActions(onDone: () => void) {
  const invalidate = useInvalidate();
  const queryClient = useQueryClient();
  const { open } = useNotification();
  const done = async (message: string) => {
    open?.({ type: 'success', message });
    onDone();
    await Promise.all([
      invalidate({ resource: 'runs', invalidates: ['list'] }),
      queryClient.invalidateQueries({ queryKey: orpc.runs.key() }),
    ]);
  };
  const replay = useMutation({
    mutationFn: (selection: InboxSelection) => client.runs.replayMany(selectionInput(selection)),
    onSuccess: async ({ results, remaining }) => {
      const failed = results.filter((result) => result.error !== null);
      if (failed.length > 0) {
        showNotification({
          color: 'orange',
          title: `${countOf(failed.length, 'run')} could not be replayed`,
          message: [...new Set(failed.map((result) => result.error))].slice(0, 3).join('; '),
        });
      }
      await done(replayedMessage(results.length - failed.length, remaining));
    },
    onError: (error) => notifyError('Could not replay the runs', error),
  });
  const dismiss = useMutation({
    mutationFn: (selection: InboxSelection) => client.runs.acknowledge(selectionInput(selection)),
    onSuccess: ({ acknowledged, remaining }) => done(dismissedMessage(acknowledged, remaining)),
    onError: (error) => notifyError('Could not dismiss the runs', error),
  });

  return { replay, dismiss };
}

function InboxToolbar({
  selection,
  news,
  onReset,
}: {
  selection: InboxSelection;
  news: number;
  onReset: () => void;
}) {
  const { replay, dismiss } = useInboxActions(onReset);
  const statusRef = useRef<HTMLDivElement>(null);
  const clear = () => {
    onReset();
    statusRef.current?.focus();
  };
  const empty = isEmptySelection(selection);
  const busy = replay.isPending || dismiss.isPending;
  const disabled = empty || busy || selection.runs.size > MAX_PICKED_RUNS;

  return (
    <Group position="apart" spacing="sm">
      <Group
        spacing="xs"
        noWrap
        sx={{ flex: '1 1 320px', minWidth: 0, minHeight: STATUS_LINE_HEIGHT }}
      >
        <Text ref={statusRef} tabIndex={-1} size="sm" aria-live="polite" sx={{ minWidth: 0 }}>
          {selectionStatus(selection, news)}
        </Text>
        <Button
          variant="subtle"
          size="xs"
          onClick={clear}
          sx={{ flex: 'none', visibility: empty && news === 0 ? 'hidden' : 'visible' }}
        >
          {empty && news > 0 ? 'Show' : 'Clear'}
        </Button>
      </Group>
      <Group spacing="xs">
        <CanAccess resource="runs" action="replay">
          <Button
            variant="default"
            leftIcon={<IconRepeat size={16} />}
            disabled={disabled}
            loading={replay.isPending}
            onClick={() => void confirmReplaySelection(selection, () => replay.mutate(selection))}
          >
            Replay
          </Button>
        </CanAccess>
        <CanAccess resource="runs" action="acknowledge">
          <Button
            variant="default"
            leftIcon={<IconChecks size={16} />}
            disabled={disabled}
            loading={dismiss.isPending}
            onClick={() => void confirmDismissSelection(selection, () => dismiss.mutate(selection))}
          >
            Dismiss
          </Button>
        </CanAccess>
      </Group>
    </Group>
  );
}

export function FailedRuns() {
  const [page, setPage] = useState(1);
  const [selection, setSelection] = useState(EMPTY_SELECTION);
  const failures = useFailureGroups(page);
  const live = failures.data?.groups ?? NO_GROUPS;
  const settled = !failures.isPlaceholderData;
  const { held, release, handlers } = useHold<readonly FailureGroup[]>(
    (current) => current ?? (settled && live.length > 0 ? live : null),
    !isEmptySelection(selection),
  );
  const groups = held ?? live;
  const pageCount = Math.ceil((failures.data?.total ?? 0) / GROUPS_PER_PAGE);
  const canSelect = useCan({ resource: 'runs', action: 'replay' }).data?.can !== false;
  const nothing = groups.length === 0 && !failures.isLoading;
  const reset = () => {
    setSelection(EMPTY_SELECTION);
    release();
  };
  const openPage = (next: number) => {
    reset();
    setPage(next);
  };
  if (settled && pageCount > 0 && page > pageCount) {
    setPage(pageCount);
  }

  return (
    <Stack spacing="md">
      <Text size="sm" color="dimmed">
        Every run that failed after its last attempt and hasn&apos;t been dismissed, whatever its
        date, grouped by job and error. Replay them, or dismiss them once handled; dismissing keeps
        the history.
      </Text>
      {canSelect && !nothing && (
        <InboxToolbar selection={selection} news={groupsWithNews(held, live)} onReset={reset} />
      )}
      {failures.isError ? (
        <LoadError
          error={failures.error}
          what="failed runs"
          onRetry={() => void failures.refetch()}
        />
      ) : nothing ? (
        <Alert color="gray" title="Nothing to triage">
          No unhandled failed runs.
        </Alert>
      ) : (
        <div {...handlers}>
          <GroupTable
            groups={groups}
            loading={failures.isLoading}
            selecting={
              canSelect ? { selection, disabled: !settled, onChange: setSelection } : undefined
            }
          />
        </div>
      )}
      {pageCount > 1 && (
        <Pagination page={page} total={pageCount} onChange={openPage} position="right" />
      )}
    </Stack>
  );
}
