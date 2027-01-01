import { RunReason, RunStatus } from '@cloud-trigger/core';
import {
  Badge,
  Box,
  Button,
  Chip,
  CloseButton,
  Group,
  Pagination,
  Select,
  Stack,
  Tabs,
  Text,
} from '@mantine/core';
import { type LogicalFilter, getDefaultFilter, useOne, useTable } from '@refinedev/core';
import { List } from '@refinedev/mantine';
import type { ReactNode } from 'react';
import { Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';

import { PageHeading } from '../../components/page-chrome';
import { LoadError } from '../../components/PageState';
import { REASON_LABEL, RunsTable } from '../../components/RunsTable';
import { useFailedRunCount } from '../../components/useFailedRunCount';
import type { JobDto, RunDto } from '../../lib/api';
import { FAILED_INBOX_PATH, triageBadge } from '../../lib/failed-runs';
import { dateTime } from '../../lib/format';
import { FinishedFromValue } from '../../lib/run-links';
import { STATUS } from '../../lib/status';
import { UrlBoolean } from '../../lib/url-filters';
import { FailedRuns } from './failed';

const STATUSES = RunStatus.options;
const REASON_OPTIONS = RunReason.options.map((value) => ({ value, label: REASON_LABEL[value] }));
const RUNS_PATH = '/runs';
const LEGACY_VIEW_PARAM = 'view';

const StatusList = z.array(RunStatus).catch([]);
const ReasonValue = RunReason.nullable().catch(null);
const LateValue = UrlBoolean.catch(false);
const TextValue = z.string().min(1).nullable().catch(null);

const hasUrlFilters = (params: URLSearchParams): boolean =>
  [...params.keys()].some((key) => key.startsWith('filters'));

export function RunList() {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const triage = triageBadge(useFailedRunCount());
  const inbox = pathname === FAILED_INBOX_PATH;
  if (!inbox && params.get(LEGACY_VIEW_PARAM) === 'failed') {
    return <Navigate to={FAILED_INBOX_PATH} replace />;
  }

  return (
    <List
      title={<PageHeading>{inbox ? 'Failed runs' : 'Runs'}</PageHeading>}
      canCreate={false}
      breadcrumb={false}
    >
      <Tabs
        value={inbox ? 'failed' : 'all'}
        onTabChange={(next) => void navigate(next === 'failed' ? FAILED_INBOX_PATH : RUNS_PATH)}
        keepMounted={false}
      >
        <Tabs.List mb="md">
          <Tabs.Tab value="all">All runs</Tabs.Tab>
          <Tabs.Tab
            value="failed"
            rightSection={
              triage && (
                <Badge size="sm" color="red" variant="filled" radius="xl" tt="none">
                  {triage.short} to triage
                </Badge>
              )
            }
          >
            Failed
          </Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="all">
          <AllRuns key={hasUrlFilters(params) ? 'filtered' : 'reset'} />
        </Tabs.Panel>
        <Tabs.Panel value="failed">
          <FailedRuns />
        </Tabs.Panel>
      </Tabs>
    </List>
  );
}

function FilterChip({
  children,
  clearLabel,
  onClear,
}: {
  children: ReactNode;
  clearLabel: string;
  onClear: () => void;
}) {
  return (
    <Badge
      size="lg"
      radius="sm"
      variant="outline"
      color="gray"
      styles={{ root: { textTransform: 'none', fontWeight: 500 } }}
      rightSection={<CloseButton size="xs" aria-label={clearLabel} onClick={onClear} />}
    >
      {children}
    </Badge>
  );
}

function JobFilterChip({ jobId, onClear }: { jobId: string; onClear: () => void }) {
  const job = useOne<JobDto>({ resource: 'jobs', id: jobId });
  const name = job.result?.name ?? (job.query.isError ? jobId : 'Loading…');

  return (
    <FilterChip clearLabel={`Stop filtering by job ${name}`} onClear={onClear}>
      Job: {name}
    </FilterChip>
  );
}

function AllRuns() {
  const { tableQuery, currentPage, setCurrentPage, pageCount, setFilters, filters } =
    useTable<RunDto>({
      resource: 'runs',
      pagination: { pageSize: 50 },
      liveMode: 'auto',
    });
  const statuses = StatusList.parse(getDefaultFilter('status', filters, 'in'));
  const reason = ReasonValue.parse(getDefaultFilter('reason', filters) ?? null);
  const lateOnly = LateValue.parse(getDefaultFilter('late', filters));
  const jobId = TextValue.parse(getDefaultFilter('jobId', filters) ?? null);
  const errorCode = TextValue.parse(getDefaultFilter('errorCode', filters) ?? null);
  const finishedFrom = FinishedFromValue.parse(getDefaultFilter('finishedFrom', filters));
  const applyFilter = (filter: LogicalFilter) => {
    setFilters([filter], 'merge');
    setCurrentPage(1);
  };
  const setStatuses = (next: string[]) =>
    applyFilter({ field: 'status', operator: 'in', value: next.length > 0 ? next : undefined });
  const setReason = (next: string | null) =>
    applyFilter({ field: 'reason', operator: 'eq', value: next ?? undefined });
  const setLateOnly = (next: boolean) =>
    applyFilter({ field: 'late', operator: 'eq', value: next ? true : undefined });
  const clearJob = () => applyFilter({ field: 'jobId', operator: 'eq', value: undefined });
  const clearErrorCode = () =>
    applyFilter({ field: 'errorCode', operator: 'eq', value: undefined });
  const clearFinishedFrom = () =>
    applyFilter({ field: 'finishedFrom', operator: 'eq', value: undefined });

  const filtered =
    statuses.length > 0 ||
    reason !== null ||
    lateOnly ||
    jobId !== null ||
    errorCode !== null ||
    finishedFrom !== null;
  const clearFilters = () => {
    setFilters([], 'replace');
    setCurrentPage(1);
  };

  return (
    <Stack spacing="md">
      <Group position="apart" align="flex-end" spacing="sm">
        <Box
          component="fieldset"
          sx={{ flex: '1 1 320px', minWidth: 0, border: 0, margin: 0, padding: 0 }}
        >
          <legend className="ct-sr-only">Filter by status</legend>
          <Chip.Group multiple value={statuses} onChange={setStatuses}>
            <Group spacing={6} sx={{ flexWrap: 'wrap' }}>
              {STATUSES.map((s) => (
                <Chip key={s} value={s} size="sm">
                  {STATUS[s].label}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
        </Box>
        <Group spacing="sm" sx={{ flexWrap: 'wrap' }}>
          <Chip checked={lateOnly} onChange={setLateOnly} size="sm">
            Late only
          </Chip>
          <Select
            placeholder="Any reason"
            data={REASON_OPTIONS}
            value={reason}
            onChange={setReason}
            clearable
            w={180}
            aria-label="Reason"
          />
        </Group>
      </Group>
      {(jobId !== null || errorCode !== null || finishedFrom !== null) && (
        <Group spacing="sm">
          {jobId !== null && <JobFilterChip jobId={jobId} onClear={clearJob} />}
          {errorCode !== null && (
            <FilterChip
              clearLabel={`Stop filtering by error ${errorCode}`}
              onClear={clearErrorCode}
            >
              Error: {errorCode}
            </FilterChip>
          )}
          {finishedFrom !== null && (
            <FilterChip clearLabel="Stop filtering by finish time" onClear={clearFinishedFrom}>
              Finished since {dateTime(finishedFrom)}
            </FilterChip>
          )}
        </Group>
      )}
      {finishedFrom !== null && (
        <Text size="xs" color="dimmed">
          Only runs still in history are listed. Each job keeps a limited number, so the dashboard
          can count more.
        </Text>
      )}
      {tableQuery.isError ? (
        <LoadError
          error={tableQuery.error}
          what="runs"
          onRetry={() => {
            void tableQuery.refetch();
          }}
        />
      ) : (
        <RunsTable
          key={JSON.stringify([filters, currentPage])}
          live={!tableQuery.isPlaceholderData}
          runs={tableQuery.data?.data ?? []}
          loading={tableQuery.isLoading}
          empty={
            filtered ? (
              <Stack spacing="xs" align="center">
                <Text color="dimmed">No runs match these filters.</Text>
                <Button variant="default" size="xs" onClick={clearFilters}>
                  Clear filters
                </Button>
              </Stack>
            ) : undefined
          }
        />
      )}
      {pageCount > 1 && (
        <Pagination
          page={currentPage}
          total={pageCount}
          onChange={setCurrentPage}
          position="right"
        />
      )}
    </Stack>
  );
}
