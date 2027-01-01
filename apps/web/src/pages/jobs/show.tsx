import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Group,
  List,
  Menu,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import {
  CanAccess,
  useDelete,
  useInvalidate,
  useList,
  useNavigation,
  useNotification,
  useShow,
  useUpdate,
} from '@refinedev/core';
import { Show } from '@refinedev/mantine';
import {
  IconDots,
  IconHistory,
  IconPhoto,
  IconPlayerPause,
  IconPlayerPlay,
  IconPlayerTrackNext,
  IconPlugConnected,
  IconPower,
  IconTrash,
} from '@tabler/icons-react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { Fragment, Suspense, lazy, useState } from 'react';
import { Link } from 'react-router';

import { BackfillDialog } from '../../components/BackfillDialog';
import { confirmAction } from '../../components/confirm';
import { ExplainPanel } from '../../components/ExplainPanel';
import {
  ExtractConnectionDialog,
  useExtractableSlots,
} from '../../components/ExtractConnectionDialog';
import { GroupChip } from '../../components/GroupChip';
import { JobDependencies } from '../../components/JobDependencies';
import { AddStepButton, EditButton, OpenWorkflowButton } from '../../components/nav-buttons';
import { JobNextFire } from '../../components/NextFire';
import { RecordBreadcrumb, backIcon } from '../../components/page-chrome';
import { RecordLoadError } from '../../components/PageState';
import { RunsTable } from '../../components/RunsTable';
import { copyWithFallback } from '../../components/ShareButtons';
import { TimeAgo } from '../../components/TimeAgo';
import { useLiveAnalyticsRefresh } from '../../components/useLiveAnalyticsRefresh';
import { usePageTitle } from '../../components/usePageTitle';
import { WebhookPanel } from '../../components/WebhookPanel';
import { type JobDto, type RunDto, client, orpc } from '../../lib/api';
import { useNow } from '../../lib/clock';
import { errorMessage, notifyError } from '../../lib/errors';
import { dateTime, dateTimeWithLocal, duration, percent } from '../../lib/format';
import { useGroupsById } from '../../lib/groups';
import { isHalted, isHeld, needsExplaining } from '../../lib/job-state';
import { targetSummary, triggerSummary, triggerZone } from '../../lib/job-summary';
import { previewRefreshMs, upcomingTimes } from '../../lib/schedule-preview';
import { toSpec } from './form';
import { DISABLED_HINT, JobState } from './state';

const LIVE_ANALYTICS_MS = 5_000;

const HOUR_MS = 3_600_000;

const WEBHOOK_TRIGGER = 'webhook';

const HELD_HINT = 'This job is already a workflow step. Add the step in that workflow.';

const RunsOverTimeChart = lazy(async () => ({
  default: (await import('../../components/charts')).RunsOverTimeChart,
}));

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Stack spacing={2}>
      <Text size="sm" color="dimmed">
        {label}
      </Text>
      <Text size="sm" weight={500} component="div">
        {children}
      </Text>
    </Stack>
  );
}

function PanelTitle({ children }: { children: React.ReactNode }) {
  return (
    <Title order={2} size="h5">
      {children}
    </Title>
  );
}

function useJobRefresh(job: JobDto) {
  const invalidate = useInvalidate();
  const queryClient = useQueryClient();

  return () =>
    Promise.all([
      invalidate({ resource: 'jobs', invalidates: ['detail', 'list'], id: job.id }),
      invalidate({ resource: 'runs', invalidates: ['list'] }),
      queryClient.invalidateQueries({ queryKey: orpc.analytics.key() }),
      queryClient.invalidateQueries({ queryKey: orpc.jobs.explain.key({ input: { id: job.id } }) }),
      queryClient.invalidateQueries({
        queryKey: orpc.jobs.dependencies.key({ input: { id: job.id } }),
      }),
      queryClient.invalidateQueries({ queryKey: orpc.jobs.validate.key() }),
    ]);
}

function JobActions({ job }: { job: JobDto }) {
  const refresh = useJobRefresh(job);
  const { open } = useNotification();
  const runNow = useMutation({
    mutationFn: () => client.jobs.run({ id: job.id }),
    onSuccess: async () => {
      open?.({ type: 'success', message: 'Run queued' });
      await refresh();
    },
    onError: (e) => notifyError('Could not start the run', e),
  });
  const toggle = useMutation({
    mutationFn: () =>
      job.pausedReason === null
        ? client.jobs.pause({ id: job.id })
        : client.jobs.resume({ id: job.id }),
    onSuccess: async (updated) => {
      open?.({
        type: 'success',
        message: updated.pausedReason === null ? 'Job resumed' : 'Job paused',
      });
      await refresh();
    },
    onError: (e) => notifyError('Could not update the job', e),
  });

  return (
    <CanAccess resource="jobs" action="run">
      <Button
        leftIcon={<IconPlayerTrackNext size={16} />}
        loading={runNow.isPending}
        onClick={() => runNow.mutate()}
      >
        Run now
      </Button>
      {job.enabled && (
        <Button
          variant="default"
          leftIcon={
            job.pausedReason === null ? <IconPlayerPause size={16} /> : <IconPlayerPlay size={16} />
          }
          loading={toggle.isPending}
          onClick={() => toggle.mutate()}
        >
          {job.pausedReason === null ? 'Pause' : 'Resume'}
        </Button>
      )}
    </CanAccess>
  );
}

function EnableButton({ job }: { job: JobDto }) {
  const refresh = useJobRefresh(job);
  const { mutate: update, mutation } = useUpdate<JobDto>();
  const enable = () =>
    update(
      {
        resource: 'jobs',
        id: job.id,
        values: { ...toSpec(job), enabled: true, expectedVersion: job.version },
        mutationMode: 'pessimistic',
        successNotification: { type: 'success', message: 'Job enabled' },
        errorNotification: (error) => ({
          type: 'error',
          message: 'Could not enable the job',
          description: errorMessage(error),
        }),
      },
      { onSuccess: () => void refresh() },
    );

  return (
    <CanAccess resource="jobs" action="edit">
      <Button
        size="xs"
        color="gray"
        variant="default"
        leftIcon={<IconPower size={14} />}
        loading={mutation.isPending}
        onClick={enable}
      >
        Enable job
      </Button>
    </CanAccess>
  );
}

function MoreActions({ job }: { job: JobDto }) {
  const [dialog, setDialog] = useState<'backfill' | 'extract' | null>(null);
  const close = () => setDialog(null);
  const slots = useExtractableSlots(job);
  const { list } = useNavigation();
  const { mutate: remove } = useDelete<JobDto>();
  const canBackfill = job.upstreamJobIds.length === 0;
  const canExtract = job.workflowId === null && slots.length > 0;
  const copyBadge = () => {
    const url = `${window.location.origin}/badges/jobs/${job.id}.svg`;
    void copyWithFallback({
      value: `![${job.name}](${url})`,
      copiedTitle: 'Badge Markdown copied',
      fallbackTitle: 'Status badge Markdown',
      note: 'Paste it into a README. Viewers outside Cloud Trigger only see the badge when the server runs with BADGES_PUBLIC=true.',
    });
  };
  const deleteJob = () =>
    void confirmAction({
      title: `Delete ${job.name}?`,
      message: 'The job stops running. Its run history stays until retention removes it.',
      confirmLabel: 'Delete job',
      onConfirm: () =>
        remove(
          { resource: 'jobs', id: job.id, mutationMode: 'pessimistic' },
          { onSuccess: () => list('jobs') },
        ),
    });

  return (
    <>
      <Menu position="bottom-end" withinPortal>
        <Menu.Target>
          <Button variant="default" rightIcon={<IconDots size={16} />}>
            More
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          {canBackfill && (
            <CanAccess resource="jobs" action="backfill">
              <Menu.Item icon={<IconHistory size={16} />} onClick={() => setDialog('backfill')}>
                Backfill past runs…
              </Menu.Item>
            </CanAccess>
          )}
          {canExtract && (
            <CanAccess resource="jobs" action="extract">
              <Menu.Item
                icon={<IconPlugConnected size={16} />}
                onClick={() => setDialog('extract')}
              >
                Extract connection…
              </Menu.Item>
            </CanAccess>
          )}
          <Menu.Item icon={<IconPhoto size={16} />} onClick={copyBadge}>
            Copy status badge Markdown
          </Menu.Item>
          {job.workflowId === null && (
            <CanAccess resource="jobs" action="delete">
              <Menu.Divider />
              <Menu.Item color="red" icon={<IconTrash size={16} />} onClick={deleteJob}>
                Delete job…
              </Menu.Item>
            </CanAccess>
          )}
        </Menu.Dropdown>
      </Menu>
      {canBackfill && <BackfillDialog job={job} opened={dialog === 'backfill'} onClose={close} />}
      {canExtract && (
        <ExtractConnectionDialog job={job} opened={dialog === 'extract'} onClose={close} />
      )}
    </>
  );
}

const lastWeek = (jobId: string) => ({
  from: dayjs().subtract(7, 'day').toISOString(),
  to: dayjs().add(1, 'minute').toISOString(),
  jobId,
});

function useSchedulePreview(job: JobDto) {
  return useQuery({
    queryKey: [
      ...orpc.jobs.validate.key({ type: 'query' }),
      job.id,
      job.version,
      job.schedule.nextFireAt,
    ],
    queryFn: () => client.jobs.validate(toSpec(job)),
    enabled: job.trigger.type !== WEBHOOK_TRIGGER,
    retry: false,
    refetchInterval: ({ state }) => previewRefreshMs(state.data?.nextFireTimes ?? [], Date.now()),
  });
}

function JobOverview({ job, description }: { job: JobDto; description: string | undefined }) {
  const summary = useQuery({
    queryKey: [...orpc.analytics.summary.key({ type: 'query' }), job.id],
    queryFn: () => client.analytics.summary(lastWeek(job.id)),
  });
  const s = summary.data;

  return (
    <Stack spacing="lg">
      <SimpleGrid cols={4} breakpoints={[{ maxWidth: 'md', cols: 2 }]} className="ct-panel" p="lg">
        <Fact label="State">
          <JobState job={job} />
        </Fact>
        <Fact label="Schedule">
          {description === undefined ||
          job.trigger.type === 'manual' ||
          job.trigger.type === 'rrule'
            ? triggerSummary(job)
            : description}
        </Fact>
        <Fact label="Next run">
          <JobNextFire job={job} zone={triggerZone(job.trigger)} />
        </Fact>
        <Fact label="Target">
          <Text size="sm" className="ct-mono" lineClamp={2} sx={{ overflowWrap: 'anywhere' }}>
            {targetSummary(job)}
          </Text>
        </Fact>
        <Fact label="Runs, last 7 days">{s ? s.total.toLocaleString() : '—'}</Fact>
        <Fact label="Success rate">{percent(s?.successRate ?? null)}</Fact>
        <Fact label="p95 latency">{duration(s?.p95Ms)}</Fact>
        <Fact label="Last success">
          <TimeAgo at={job.schedule.lastSuccessAt} />
        </Fact>
      </SimpleGrid>
      {job.slaBreachedAt !== null && (
        <Alert color="gray" variant="outline" title="Breaching its SLA">
          No run has succeeded within the job&apos;s since-last-success window (flagged{' '}
          {dateTime(job.slaBreachedAt)}). The next successful run clears this.
        </Alert>
      )}
      {isHeld(job) && <HeldNotice job={job} />}
      {!job.enabled && (
        <Alert color="gray" title="Disabled">
          <Stack spacing="xs">
            <Text size="sm">{DISABLED_HINT}</Text>
            <Group>
              <EnableButton job={job} />
            </Group>
          </Stack>
        </Alert>
      )}
    </Stack>
  );
}

function HeldNotice({ job }: { job: JobDto }) {
  const holders = useQueries({
    queries: job.heldBy.map((id) => orpc.workflows.get.queryOptions({ input: { id } })),
  });

  return (
    <Alert color="signal" variant="light" title="Runs as a workflow step">
      <Text size="sm">
        Its own trigger is on hold while it is a step of{' '}
        {job.heldBy.map((id, index) => (
          <Fragment key={id}>
            {index > 0 && ', '}
            <Anchor component={Link} to={`/workflows/show/${id}`}>
              {holders[index]?.data?.name ?? 'a workflow'}
            </Anchor>
          </Fragment>
        ))}
        . Turn on “Also run on its own trigger” for the step to change that.
      </Text>
    </Alert>
  );
}

function UpcomingRuns({ job, times }: { job: JobDto; times: readonly string[] }) {
  const now = useNow();
  const halted = isHalted(job) || isHeld(job);
  const zone = triggerZone(job.trigger);

  return (
    <Stack className="ct-panel" p="lg" spacing="xs">
      <PanelTitle>
        {halted
          ? !job.enabled
            ? 'Would run at, once enabled'
            : isHeld(job)
              ? 'Would run at, without the workflow'
              : 'Would run at, after resume'
          : 'Upcoming runs'}
      </PanelTitle>
      <Box sx={{ opacity: halted ? 0.6 : 1 }}>
        <List size="sm" spacing={2}>
          {upcomingTimes(times, now).map((t) => (
            <List.Item key={t}>
              {zone === undefined ? dateTime(t) : dateTimeWithLocal(t, zone)}
            </List.Item>
          ))}
        </List>
      </Box>
    </Stack>
  );
}

function RunsChart({ job }: { job: JobDto }) {
  const series = useQuery({
    queryKey: [...orpc.analytics.timeseries.key({ type: 'query' }), job.id],
    queryFn: () => client.analytics.timeseries({ ...lastWeek(job.id), bucket: 'hour' }),
  });
  const points = series.data ?? [];

  return (
    <Stack className="ct-panel" p="lg" spacing="xs">
      <PanelTitle>Runs by outcome, last 7 days</PanelTitle>
      {series.isSuccess && points.length === 0 ? (
        <Text size="sm" color="dimmed" py="xl" align="center">
          No runs in the last 7 days.
        </Text>
      ) : (
        <Suspense fallback={<Skeleton height={220} radius="sm" />}>
          <RunsOverTimeChart
            points={points}
            height={220}
            loading={series.isLoading}
            bucketMs={HOUR_MS}
          />
        </Suspense>
      )}
    </Stack>
  );
}

const recentRunsEmpty = (job: JobDto): string => {
  if (job.workflowId !== null && job.trigger.type === 'manual') {
    return 'No runs yet. This job runs as a step of its workflow, or use Run now.';
  }
  if (job.schedule.nextFireAt === null) {
    return 'No runs yet. Use Run now to start one.';
  }

  return 'No runs yet. Use Run now, or wait for the next scheduled run.';
};

function RecentRuns({ job }: { job: JobDto }) {
  const runs = useList<RunDto>({
    resource: 'runs',
    filters: [{ field: 'jobId', operator: 'eq', value: job.id }],
    pagination: { pageSize: 25 },
  });
  const items = runs.result.data;

  return (
    <Stack className="ct-panel" spacing={0}>
      <Box p="lg" pb="xs">
        <PanelTitle>Recent runs</PanelTitle>
      </Box>
      <RunsTable
        runs={items}
        showJob={false}
        loading={runs.query.isLoading}
        empty={recentRunsEmpty(job)}
      />
    </Stack>
  );
}

function JobDetails({ job }: { job: JobDto }) {
  const groups = useGroupsById();
  const group = job.groupId ? groups.get(job.groupId) : undefined;
  const environment = job.environment ?? group?.environment ?? null;
  const preview = useSchedulePreview(job);
  const times = preview.data?.nextFireTimes ?? [];

  return (
    <Stack spacing="lg">
      {(job.description || group || environment) && (
        <Group spacing="sm">
          {group && <GroupChip group={group} />}
          {environment && (
            <Badge variant="light" color="gray" tt="none">
              {job.environment ? environment : `${environment} (from group)`}
            </Badge>
          )}
          {job.description && <Text color="dimmed">{job.description}</Text>}
        </Group>
      )}
      <JobOverview job={job} description={preview.data?.description} />
      <ExplainPanel job={job} zone={triggerZone(job.trigger)} defaultOpen={needsExplaining(job)} />
      <RecentRuns job={job} />
      <SimpleGrid
        cols={times.length > 0 ? 2 : 1}
        spacing="lg"
        breakpoints={[{ maxWidth: 'md', cols: 1 }]}
      >
        {times.length > 0 && <UpcomingRuns job={job} times={times} />}
        <RunsChart job={job} />
      </SimpleGrid>
      {job.trigger.type === 'webhook' && <WebhookPanel id={job.id} starts="a run" />}
      <JobDependencies job={job} />
    </Stack>
  );
}

function JobHeaderButtons({ job }: { job: JobDto | undefined }) {
  if (!job) {
    return null;
  }

  return (
    <Group spacing="xs">
      <JobActions job={job} />
      {job.workflowId === null ? (
        <>
          <AddStepButton jobId={job.id} unavailable={isHeld(job) ? HELD_HINT : undefined} />
          <EditButton resource="jobs" recordItemId={job.id} />
        </>
      ) : (
        <OpenWorkflowButton workflowId={job.workflowId} />
      )}
      <MoreActions job={job} />
    </Group>
  );
}

export function JobShow() {
  const { query } = useShow<JobDto>({ resource: 'jobs', errorNotification: false });
  const job = query.data?.data;
  usePageTitle(job?.name, 'Jobs');
  useLiveAnalyticsRefresh(LIVE_ANALYTICS_MS);

  if (query.isError) {
    return (
      <RecordLoadError
        error={query.error}
        onRetry={() => void query.refetch()}
        resource="Job"
        listPath="/jobs"
        listLabel="Jobs"
      />
    );
  }

  return (
    <Show
      isLoading={query.isLoading}
      goBack={backIcon}
      breadcrumb={
        <RecordBreadcrumb trail={[{ label: 'Jobs', to: '/jobs' }]} current={job?.name ?? 'Job'} />
      }
      title={
        <Title order={1} size="h3" sx={{ overflowWrap: 'anywhere' }}>
          {job?.name ?? 'Job'}
        </Title>
      }
      headerButtons={<JobHeaderButtons job={job} />}
    >
      {job && <JobDetails key={job.id} job={job} />}
    </Show>
  );
}
