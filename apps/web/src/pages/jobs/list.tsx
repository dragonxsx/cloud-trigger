import type { JobSortField } from '@cloud-trigger/core';
import {
  Anchor,
  Badge,
  Box,
  Button,
  Group,
  Pagination,
  Stack,
  Table,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { type CrudFilter, type CrudSort, useNavigation, useTable } from '@refinedev/core';
import { List } from '@refinedev/mantine';
import { IconArrowDown, IconArrowUp, IconArrowsSort } from '@tabler/icons-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';

import { GroupChip } from '../../components/GroupChip';
import { JobNextFire } from '../../components/NextFire';
import { PageHeading } from '../../components/page-chrome';
import { LoadError } from '../../components/PageState';
import { TableScroll } from '../../components/TableScroll';
import { TimeAgo } from '../../components/TimeAgo';
import type { GroupDto, JobDto } from '../../lib/api';
import { useGroups } from '../../lib/groups';
import { hasJobFilters, jobListFilters } from '../../lib/job-filters';
import {
  targetSummary,
  triggerExpression,
  triggerSummary,
  triggerZone,
} from '../../lib/job-summary';
import { JobFilters } from './filters';
import { JobState } from './state';
import { JobToolbar } from './toolbar';

function MemberOf({
  groupId,
  groups,
}: {
  groupId: string | null;
  groups: ReadonlyMap<string, GroupDto>;
}) {
  const group = groupId === null ? undefined : groups.get(groupId);

  return group ? <GroupChip group={group} /> : null;
}

function SortHeader({
  field,
  label,
  sorter,
  onSort,
  align = 'left',
  pinned = false,
}: {
  field: JobSortField;
  label: string;
  sorter: CrudSort | undefined;
  onSort: (sorters: CrudSort[]) => void;
  align?: 'left' | 'right';
  pinned?: boolean;
}) {
  const active = sorter?.field === field ? sorter.order : undefined;
  const next = active === 'asc' ? 'desc' : 'asc';
  const icon =
    active === 'asc' ? (
      <IconArrowUp size={14} />
    ) : active === 'desc' ? (
      <IconArrowDown size={14} />
    ) : (
      <IconArrowsSort size={14} opacity={0.5} />
    );

  return (
    <th
      {...(pinned && { className: 'ct-pin ct-pin-name' })}
      style={{ textAlign: align }}
      aria-label={label}
      aria-sort={active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : 'none'}
    >
      <UnstyledButton
        onClick={() => onSort([{ field, order: next }])}
        sx={{ font: 'inherit', fontWeight: 'inherit', color: 'inherit' }}
      >
        <Group spacing={4} noWrap position={align === 'right' ? 'right' : 'left'}>
          <span>{label}</span>
          {icon}
        </Group>
      </UnstyledButton>
    </th>
  );
}

const STEPS_PARAM = 'steps';
const ALL_STEPS = 'all';
const WITHOUT_STEPS: CrudFilter[] = [{ field: 'inWorkflow', operator: 'eq', value: false }];
const WITH_STEPS: CrudFilter[] = [{ field: 'inWorkflow', operator: 'eq', value: undefined }];

const SCHEDULE_TOOLTIP_EVENTS = { hover: true, focus: true, touch: true };

function ScheduleCell({ job }: { job: JobDto }) {
  const expression = triggerExpression(job);

  return (
    <Tooltip
      label={expression}
      disabled={expression === undefined}
      withArrow
      events={SCHEDULE_TOOLTIP_EVENTS}
    >
      <Text
        size="sm"
        tabIndex={expression === undefined ? undefined : 0}
        sx={expression === undefined ? {} : { cursor: 'help' }}
      >
        {triggerSummary(job)}
        {expression !== undefined && <span className="ct-sr-only"> ({expression})</span>}
      </Text>
    </Tooltip>
  );
}

function JobRow({ job, groups }: { job: JobDto; groups: ReadonlyMap<string, GroupDto> }) {
  const { showUrl } = useNavigation();

  return (
    <tr>
      <td className="ct-pin ct-pin-name">
        <Tooltip label={job.name} withArrow multiline width={320} openDelay={400}>
          <Anchor
            component={Link}
            to={showUrl('jobs', job.id)}
            weight={600}
            size="sm"
            lineClamp={2}
            sx={{ overflowWrap: 'anywhere' }}
          >
            {job.name}
          </Anchor>
        </Tooltip>
        {(job.tags.length > 0 || job.groupId !== null || job.environment) && (
          <Group spacing={4} mt={2}>
            <MemberOf groupId={job.groupId} groups={groups} />
            {job.environment && (
              <Badge size="xs" variant="light" color="gray" tt="none">
                {job.environment}
              </Badge>
            )}
            {job.tags.map((t) => (
              <Badge key={t} size="xs" variant="outline" color="gray" tt="none">
                {t}
              </Badge>
            ))}
          </Group>
        )}
      </td>
      <td>
        <JobState job={job} />
      </td>
      <td style={{ minWidth: 170 }}>
        <ScheduleCell job={job} />
      </td>
      <td style={{ minWidth: 200, maxWidth: 320 }}>
        <Tooltip label={targetSummary(job)} withArrow multiline width={320} openDelay={400}>
          <Text size="sm" color="dimmed" lineClamp={2} sx={{ overflowWrap: 'anywhere' }}>
            {targetSummary(job)}
          </Text>
        </Tooltip>
      </td>
      <td>
        <JobNextFire job={job} zone={triggerZone(job.trigger)} />
      </td>
      <td>
        <TimeAgo at={job.schedule.lastSuccessAt} color="dimmed" />
      </td>
      <td style={{ textAlign: 'right' }}>
        <Text size="sm" color={job.schedule.consecutiveFailures > 0 ? 'red' : 'dimmed'}>
          {job.schedule.consecutiveFailures}
        </Text>
      </td>
    </tr>
  );
}

function EmptyJobs({
  filtered,
  stepsHidden,
  onClear,
  onShowSteps,
}: {
  filtered: boolean;
  stepsHidden: boolean;
  onClear: () => void;
  onShowSteps: () => void;
}) {
  return (
    <Stack align="center" spacing="xs" p="lg">
      <Text color="dimmed" align="center">
        {filtered
          ? 'No jobs match these filters.'
          : 'No jobs yet. Create one to start calling an endpoint on a schedule.'}
        {filtered && stepsHidden && ' Workflow steps are hidden.'}
      </Text>
      <Group spacing="xs" position="center">
        {filtered && (
          <Button variant="default" size="xs" onClick={onClear}>
            Clear filters
          </Button>
        )}
        {stepsHidden && (
          <Button variant="default" size="xs" onClick={onShowSteps}>
            Show workflow steps
          </Button>
        )}
      </Group>
    </Stack>
  );
}

export function JobList() {
  const bare = useLocation().search === '';
  const [visit, setVisit] = useState({ bare, count: 0 });
  if (visit.bare !== bare) {
    setVisit({ bare, count: visit.count + (bare ? 1 : 0) });
  }

  return (
    <List title={<PageHeading>Jobs</PageHeading>} headerButtons={<JobToolbar />}>
      <JobTable key={visit.count} />
    </List>
  );
}

function useStepsParam() {
  const [params, setParams] = useSearchParams();
  const showSteps = params.get(STEPS_PARAM) === ALL_STEPS;
  const setShowSteps = (show: boolean) =>
    setParams(
      (current) => {
        const updated = new URLSearchParams(current);
        updated.delete('currentPage');
        if (show) {
          updated.set(STEPS_PARAM, ALL_STEPS);
        } else {
          updated.delete(STEPS_PARAM);
        }

        return updated;
      },
      { replace: true },
    );

  return { showSteps, setShowSteps };
}

function JobTable() {
  const { showSteps, setShowSteps } = useStepsParam();
  const {
    tableQuery,
    currentPage,
    setCurrentPage,
    pageCount,
    filters,
    setFilters,
    sorters,
    setSorters,
  } = useTable<JobDto>({
    resource: 'jobs',
    pagination: { pageSize: 20 },
    sorters: { mode: 'server' },
    filters: { permanent: showSteps ? WITH_STEPS : WITHOUT_STEPS },
    syncWithLocation: true,
  });
  const [pagedSteps, setPagedSteps] = useState(showSteps);
  if (pagedSteps !== showSteps) {
    setPagedSteps(showSteps);
    setCurrentPage(1);
  }
  const applied = jobListFilters(filters);
  const [draft, setDraft] = useState({ base: applied.search, value: applied.search });
  const search = draft.base === applied.search ? draft.value : applied.search;
  const [debounced] = useDebouncedValue(search, 250);
  useEffect(() => {
    setFilters([{ field: 'search', operator: 'contains', value: debounced || undefined }], 'merge');
  }, [debounced, setFilters]);
  const sorter = sorters[0];
  const items = tableQuery.data?.data ?? [];
  const changeSort = (next: CrudSort[]) => {
    setSorters(next);
    setCurrentPage(1);
  };
  const { groups } = useGroups();
  const groupsById = useMemo(() => new Map(groups.map((group) => [group.id, group])), [groups]);
  const changeSearch = (value: string) => {
    setDraft({ base: applied.search, value });
    setCurrentPage(1);
  };
  const changeFilter = (field: string, value: string | true | undefined) => {
    setFilters([{ field, operator: 'eq', value }], 'merge');
    setCurrentPage(1);
  };
  const clearFilters = () => {
    setDraft({ base: '', value: '' });
    setFilters([], 'replace');
    setCurrentPage(1);
  };

  return (
    <Stack spacing="md">
      <JobFilters
        applied={applied}
        search={search}
        groups={groups}
        updating={tableQuery.isFetching && !tableQuery.isLoading}
        showSteps={showSteps}
        onSearch={changeSearch}
        onChange={changeFilter}
        onShowSteps={setShowSteps}
      />
      {tableQuery.isError ? (
        <LoadError error={tableQuery.error} what="jobs" onRetry={() => void tableQuery.refetch()} />
      ) : items.length === 0 && !tableQuery.isLoading ? (
        <EmptyJobs
          filtered={hasJobFilters(applied)}
          stepsHidden={!showSteps}
          onClear={clearFilters}
          onShowSteps={() => setShowSteps(true)}
        />
      ) : (
        <Box
          sx={{
            opacity: tableQuery.isFetching && !tableQuery.isLoading ? 0.6 : 1,
            transition: 'opacity 150ms',
          }}
          aria-busy={tableQuery.isFetching}
        >
          <TableScroll label="Jobs">
            <Table highlightOnHover verticalSpacing="xs" className="ct-table" miw={920}>
              <thead>
                <tr>
                  <SortHeader
                    field="name"
                    label="Name"
                    sorter={sorter}
                    onSort={changeSort}
                    pinned
                  />
                  <th>State</th>
                  <th>Schedule</th>
                  <th>Target</th>
                  <SortHeader
                    field="nextRun"
                    label="Next run"
                    sorter={sorter}
                    onSort={changeSort}
                  />
                  <SortHeader
                    field="lastSuccess"
                    label="Last success"
                    sorter={sorter}
                    onSort={changeSort}
                  />
                  <SortHeader
                    field="failures"
                    label="Failures in a row"
                    sorter={sorter}
                    onSort={changeSort}
                    align="right"
                  />
                </tr>
              </thead>
              <tbody>
                {items.map((job) => (
                  <JobRow key={job.id} job={job} groups={groupsById} />
                ))}
              </tbody>
            </Table>
          </TableScroll>
        </Box>
      )}
      {pageCount > 1 && (
        <Group position="right">
          <Pagination page={currentPage} total={pageCount} onChange={setCurrentPage} />
        </Group>
      )}
    </Stack>
  );
}
