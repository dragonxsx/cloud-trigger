import { Anchor, Button, Checkbox, Group, Skeleton, Table, Text } from '@mantine/core';
import { IconArrowUp } from '@tabler/icons-react';
import { type MouseEvent, type ReactNode, useMemo } from 'react';
import { Link, useNavigate } from 'react-router';

import type { RunDto } from '../lib/api';
import { countOf, dateTime, duration } from '../lib/format';
import { heldRows, holdRows } from '../lib/held-rows';
import { errorText, lastResult } from '../lib/run-result';
import { LateBadge, STATUS, StatusBadge } from '../lib/status';
import { TableScroll } from './TableScroll';
import { TimeAgo } from './TimeAgo';
import { useHold } from './useHold';

export const REASON_LABEL: Record<RunDto['reason'], string> = {
  scheduled: 'Scheduled',
  manual: 'Run now',
  retry: 'Retry',
  catchup: 'Catch-up',
  backfill: 'Backfill',
  chained: 'Chained',
  replay: 'Replay',
  event: 'Event',
  workflow: 'Workflow',
};

export const runLabel = (run: Pick<RunDto, 'status' | 'jobName' | 'scheduledAt'>): string =>
  `${STATUS[run.status].label} run of ${run.jobName}, ${dateTime(run.scheduledAt)}`;

export interface RunSelection {
  readonly selected: ReadonlySet<string>;
  readonly onChange: (selected: ReadonlySet<string>) => void;
  readonly allLabel: string;
  readonly locked?: boolean;
}

const SKELETON_ROWS = 6;
const INTERACTIVE = 'a, button, input, label, [role="button"]';

function SkeletonRows({ rows, columns }: { rows: number; columns: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_row, row) => (
        <tr key={row}>
          {Array.from({ length: columns }, (_cell, column) => (
            <td key={column}>
              <Skeleton height={14} radius="sm" width={column === 0 ? 90 : '70%'} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

export function RunsTable({
  runs,
  showJob = true,
  selection,
  loading = false,
  live = true,
  skeletonRows = SKELETON_ROWS,
  empty,
}: {
  runs: readonly RunDto[];
  showJob?: boolean;
  selection?: RunSelection | undefined;
  loading?: boolean;
  live?: boolean;
  skeletonRows?: number;
  empty?: ReactNode;
}) {
  const navigate = useNavigate();
  const { held, replace, handlers } = useHold<readonly RunDto[]>((current) =>
    holdRows(current, runs),
  );
  const { shown, incoming } = useMemo(() => heldRows(live ? held : null, runs), [held, live, runs]);
  const openRun = (e: MouseEvent<HTMLTableRowElement>, id: string) => {
    if (e.target instanceof Element && e.target.closest(INTERACTIVE)) {
      return;
    }
    if ((window.getSelection()?.toString() ?? '') !== '') {
      return;
    }
    const to = `/runs/show/${id}`;
    if (e.metaKey || e.ctrlKey) {
      window.open(to, '_blank', 'noopener');

      return;
    }
    void navigate(to);
  };

  const selectShown = (checked: boolean) => {
    const next = new Set(selection?.selected);
    for (const run of shown) {
      if (checked) {
        next.add(run.id);
      } else {
        next.delete(run.id);
      }
    }
    selection?.onChange(next);
  };

  const columns = 7 + (showJob ? 1 : 0) + (selection ? 1 : 0);

  if (!loading && runs.length === 0) {
    return (
      <Text color="dimmed" p="lg" align="center" component="div">
        {empty ?? 'No runs yet. Runs appear here as soon as a job fires or you use Run now.'}
      </Text>
    );
  }

  return (
    <div {...(live && handlers)}>
      <div aria-live="polite">
        {incoming > 0 && (
          <Button
            variant="light"
            size="xs"
            fullWidth
            mb="xs"
            leftIcon={<IconArrowUp size={14} />}
            onClick={() => replace(runs)}
          >
            {`Show ${countOf(incoming, 'new run')}`}
          </Button>
        )}
      </div>
      <TableScroll label="Runs">
        <Table
          highlightOnHover
          verticalSpacing="xs"
          className="ct-table"
          miw={760}
          aria-busy={loading}
        >
          <thead>
            <tr>
              {selection && (
                <th style={{ width: 36 }}>
                  <Checkbox
                    aria-label={selection.allLabel}
                    disabled={loading || shown.length === 0 || selection.locked === true}
                    checked={shown.length > 0 && shown.every((r) => selection.selected.has(r.id))}
                    indeterminate={
                      shown.some((r) => selection.selected.has(r.id)) &&
                      !shown.every((r) => selection.selected.has(r.id))
                    }
                    onChange={(e) => selectShown(e.currentTarget.checked)}
                  />
                </th>
              )}
              <th className={showJob ? undefined : 'ct-pin'}>Status</th>
              {showJob && <th className="ct-pin">Job</th>}
              <th>Scheduled</th>
              <th>Reason</th>
              <th style={{ textAlign: 'right' }}>Attempts</th>
              <th style={{ textAlign: 'right' }}>HTTP</th>
              <th style={{ textAlign: 'right' }}>Duration</th>
              <th>Error</th>
            </tr>
          </thead>
          <tbody>
            {loading && runs.length === 0 ? (
              <SkeletonRows rows={skeletonRows} columns={columns} />
            ) : (
              shown.map((run) => {
                const result = lastResult(run);
                const error = run.status === 'skipped' ? run.skipReason : errorText(result?.error);

                return (
                  <tr
                    key={run.id}
                    onClick={(e) => openRun(e, run.id)}
                    style={{ cursor: 'pointer' }}
                  >
                    {selection && (
                      <td>
                        <Checkbox
                          aria-label={`Select ${runLabel(run)}`}
                          checked={selection.selected.has(run.id)}
                          disabled={selection.locked === true}
                          onChange={(e) => {
                            const next = new Set(selection.selected);
                            if (e.currentTarget.checked) {
                              next.add(run.id);
                            } else {
                              next.delete(run.id);
                            }
                            selection.onChange(next);
                          }}
                        />
                      </td>
                    )}
                    <td className={showJob ? undefined : 'ct-pin'}>
                      <Group spacing={4} noWrap>
                        <Anchor
                          component={Link}
                          to={`/runs/show/${run.id}`}
                          underline={false}
                          aria-label={`Open ${runLabel(run)}`}
                        >
                          <StatusBadge status={run.status} />
                        </Anchor>
                        {run.late && <LateBadge reasons={run.lateReasons} />}
                      </Group>
                    </td>
                    {showJob && (
                      <td className="ct-pin">
                        <Anchor component={Link} to={`/jobs/show/${run.jobId}`} size="sm">
                          {run.jobName}
                        </Anchor>
                      </td>
                    )}
                    <td>
                      <TimeAgo at={run.scheduledAt} />
                    </td>
                    <td>
                      <Text size="sm" color="dimmed">
                        {REASON_LABEL[run.reason]}
                      </Text>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <Text size="sm">{run.attempts.length}</Text>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <Text size="sm" className="ct-mono">
                        {result?.statusCode ?? '—'}
                      </Text>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <Text size="sm">{duration(result?.durationMs)}</Text>
                    </td>
                    <td style={{ maxWidth: 320 }}>
                      <Text size="sm" color="dimmed" lineClamp={1} title={error || undefined}>
                        {error}
                      </Text>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </Table>
      </TableScroll>
    </div>
  );
}
