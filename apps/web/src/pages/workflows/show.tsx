import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  Stack,
  Table,
  Text,
  Title,
  Tooltip,
} from '@mantine/core';
import { CanAccess, useList, useNavigation, useNotification, useShow } from '@refinedev/core';
import { DeleteButton, Show } from '@refinedev/mantine';
import { IconPlayerTrackNext } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Link } from 'react-router';

import { EditButton } from '../../components/nav-buttons';
import { NextFire } from '../../components/NextFire';
import { PageHeading, RecordBreadcrumb, backIcon } from '../../components/page-chrome';
import { LoadError, PageLoader, RecordLoadError } from '../../components/PageState';
import { TableScroll } from '../../components/TableScroll';
import { TimeAgo } from '../../components/TimeAgo';
import { usePageTitle } from '../../components/usePageTitle';
import { WebhookPanel } from '../../components/WebhookPanel';
import {
  DetailHeader,
  GraphInspectorLayout,
} from '../../components/workflow-canvas/GraphInspectorLayout';
import { KIND_LABEL } from '../../components/workflow-canvas/StepNode';
import { useCanvasSelection } from '../../components/workflow-canvas/use-canvas-selection';
import { WorkflowGraph } from '../../components/WorkflowGraph';
import { type WorkflowDto, type WorkflowRunDto, client } from '../../lib/api';
import { notifyError } from '../../lib/errors';
import { dateTime } from '../../lib/format';
import { targetSummary, triggerSummary } from '../../lib/job-summary';
import { OUTCOME_VERB } from '../../lib/workflow-run';
import { RUN_REASON, WorkflowRunBadge } from './run';

function RunNowButton({ workflow }: { workflow: WorkflowDto }) {
  const { show } = useNavigation();
  const { open } = useNotification();
  const start = useMutation({
    mutationFn: () => client.workflows.run({ id: workflow.id }),
    onSuccess: (run) => {
      open?.({ type: 'success', message: 'Workflow started' });
      show('workflow-runs', run.id);
    },
    onError: (e) => notifyError('Could not start the workflow', e),
  });

  return (
    <CanAccess resource="workflows" action="run">
      <Tooltip
        label="This workflow is disabled. Edit it and turn on Enabled to run it."
        disabled={workflow.enabled}
        withArrow
        multiline
        width={240}
        events={{ hover: true, focus: true, touch: true }}
      >
        <span tabIndex={workflow.enabled ? undefined : 0}>
          <Button
            leftIcon={<IconPlayerTrackNext size={16} />}
            loading={start.isPending}
            disabled={!workflow.enabled}
            onClick={() => start.mutate()}
          >
            Run now
          </Button>
        </span>
      </Tooltip>
    </CanAccess>
  );
}

function StepList({ workflow }: { workflow: WorkflowDto }) {
  return (
    <Stack className="ct-panel" p="lg" spacing="xs">
      <Title order={2} size="h4">
        Steps
      </Title>
      <TableScroll label="Steps">
        <Table verticalSpacing={4} fontSize="sm" className="ct-table" miw={520}>
          <thead>
            <tr>
              <th className="ct-pin ct-pin-name">Step</th>
              <th>Kind</th>
              <th>Starts</th>
            </tr>
          </thead>
          <tbody>
            {workflow.nodes.map((node) => {
              const incoming = workflow.edges.filter((edge) => edge.to === node.key);

              return (
                <tr key={node.key}>
                  <td className="ct-pin ct-pin-name">
                    <Text size="sm" className="ct-mono" weight={600}>
                      {node.key}
                    </Text>
                    {node.label && (
                      <Text size="xs" color="dimmed">
                        {node.label}
                      </Text>
                    )}
                  </td>
                  <td>{KIND_LABEL[node.kind]}</td>
                  <td>
                    {incoming.length === 0
                      ? 'When the workflow starts'
                      : `After ${incoming
                          .map((edge) => `${edge.from} ${OUTCOME_VERB[edge.on]}`)
                          .join(' and ')}`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </TableScroll>
    </Stack>
  );
}

function StepDetails({
  workflow,
  stepKey,
  onClose,
}: {
  workflow: WorkflowDto;
  stepKey: string;
  onClose: () => void;
}) {
  const { showUrl } = useNavigation();
  const node = workflow.nodes.find((candidate) => candidate.key === stepKey);
  if (node === undefined) {
    return null;
  }
  const incoming = workflow.edges.filter((edge) => edge.to === node.key);
  const outgoing = workflow.edges.filter((edge) => edge.from === node.key);
  const inlineJobId = workflow.inlineJobIds[node.key];

  return (
    <Stack spacing="sm">
      <DetailHeader title={node.key} subtitle={KIND_LABEL[node.kind]} onClose={onClose} />
      {node.label && <Text size="sm">{node.label}</Text>}
      {node.kind === 'job' && (
        <>
          <Text size="sm">
            {node.ownTrigger === 'hold'
              ? 'Runs only as a step; this workflow holds its own trigger.'
              : 'Also runs on its own trigger, outside this workflow.'}
          </Text>
          <Anchor component={Link} to={showUrl('jobs', node.jobId)} size="sm">
            Open the job
          </Anchor>
        </>
      )}
      {node.kind === 'inline' && (
        <Stack spacing={4}>
          <Text size="sm">
            <Text span weight={600}>
              Target:{' '}
            </Text>
            <Text span className="ct-mono" sx={{ overflowWrap: 'anywhere' }}>
              {targetSummary({ target: node.job.target })}
            </Text>
          </Text>
          <Text size="sm">
            <Text span weight={600}>
              Payload:{' '}
            </Text>
            {node.job.input?.type ?? 'static'}
          </Text>
          {inlineJobId && (
            <Anchor component={Link} to={showUrl('jobs', inlineJobId)} size="sm">
              Open the inline job
            </Anchor>
          )}
        </Stack>
      )}
      {node.kind === 'workflow' && (
        <>
          <Text size="sm">Runs another workflow and waits for it to finish.</Text>
          <Anchor component={Link} to={showUrl('workflows', node.workflowId)} size="sm">
            Open the workflow
          </Anchor>
        </>
      )}
      {node.kind === 'approval' && (
        <Text size="sm">
          {node.timeoutMs === undefined
            ? 'Waits until someone approves or rejects it.'
            : `Fails after ${String(Math.round(node.timeoutMs / 60_000))} minutes without a decision.`}
        </Text>
      )}
      <Text size="sm">
        {incoming.length === 0
          ? 'Starts when the workflow starts.'
          : `Starts after ${incoming.map((edge) => `${edge.from} ${OUTCOME_VERB[edge.on]}`).join(' and ')}.`}
      </Text>
      {outgoing.length > 0 && (
        <Text size="sm">
          Then {outgoing.map((edge) => `${edge.to} (when it ${OUTCOME_VERB[edge.on]})`).join(', ')}.
        </Text>
      )}
    </Stack>
  );
}

function WorkflowGraphSection({ workflow }: { workflow: WorkflowDto }) {
  const [selection, select] = useCanvasSelection(workflow);
  const selectedKey = selection?.type === 'node' ? selection.key : null;

  return (
    <GraphInspectorLayout
      label="Step details"
      selectedKey={selectedKey}
      graph={
        <WorkflowGraph
          nodes={workflow.nodes}
          edges={workflow.edges}
          selectedKey={selectedKey}
          onNodeClick={(key) => select(key === selectedKey ? null : { type: 'node', key })}
        />
      }
      panel={
        selectedKey === null ? null : (
          <StepDetails workflow={workflow} stepKey={selectedKey} onClose={() => select(null)} />
        )
      }
    />
  );
}

function RecentRuns({ workflow }: { workflow: WorkflowDto }) {
  const { showUrl } = useNavigation();
  const { result, query } = useList<WorkflowRunDto>({
    resource: 'workflow-runs',
    filters: [{ field: 'workflowId', operator: 'eq', value: workflow.id }],
    pagination: { pageSize: 20 },
    errorNotification: false,
    queryOptions: { refetchInterval: 5_000 },
  });
  const items = result.data;

  return (
    <Stack className="ct-panel" p="lg" spacing="xs">
      <Title order={2} size="h4">
        Recent runs
      </Title>
      {query.isError ? (
        <LoadError error={query.error} what="recent runs" onRetry={() => void query.refetch()} />
      ) : query.isLoading ? (
        <PageLoader label="Loading runs…" />
      ) : items.length === 0 ? (
        <Text size="sm" color="dimmed">
          No runs yet.
        </Text>
      ) : (
        <TableScroll label="Recent runs">
          <Table verticalSpacing={4} fontSize="sm" className="ct-table">
            <thead>
              <tr>
                <th className="ct-pin">Started</th>
                <th>Status</th>
                <th>Started by</th>
                <th>Finished</th>
              </tr>
            </thead>
            <tbody>
              {items.map((run) => (
                <tr key={run.id}>
                  <td className="ct-pin">
                    <Anchor component={Link} to={showUrl('workflow-runs', run.id)} size="sm">
                      {dateTime(run.startedAt)}
                    </Anchor>
                  </td>
                  <td>
                    <WorkflowRunBadge run={run} />
                  </td>
                  <td>{RUN_REASON[run.reason]}</td>
                  <td>
                    <TimeAgo at={run.finishedAt} />
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </TableScroll>
      )}
    </Stack>
  );
}

function WorkflowHeaderButtons({ workflow }: { workflow: WorkflowDto | undefined }) {
  const { list } = useNavigation();
  if (!workflow) {
    return null;
  }

  return (
    <Group spacing="xs">
      <RunNowButton workflow={workflow} />
      <EditButton resource="workflows" recordItemId={workflow.id} />
      <DeleteButton
        recordItemId={workflow.id}
        onSuccess={() => list('workflows')}
        confirmTitle={`Delete ${workflow.name}? Its inline jobs are deleted too.`}
        confirmOkText="Delete workflow"
        confirmCancelText="Cancel"
      />
    </Group>
  );
}

export function WorkflowShow() {
  const { query } = useShow<WorkflowDto>({ resource: 'workflows', errorNotification: false });
  const workflow = query.data?.data;
  usePageTitle(workflow?.name, 'Workflows');

  if (query.isError) {
    return (
      <RecordLoadError
        error={query.error}
        onRetry={() => void query.refetch()}
        resource="Workflow"
        listPath="/workflows"
        listLabel="Workflows"
      />
    );
  }

  return (
    <Show
      isLoading={query.isLoading}
      goBack={backIcon}
      breadcrumb={
        <RecordBreadcrumb
          trail={[{ label: 'Workflows', to: '/workflows' }]}
          current={workflow?.name ?? 'Workflow'}
        />
      }
      title={
        <Group spacing="sm">
          <PageHeading>{workflow?.name ?? 'Workflow'}</PageHeading>
          {workflow && !workflow.enabled && (
            <Badge color="gray" variant="outline" radius="sm">
              Disabled
            </Badge>
          )}
        </Group>
      }
      headerButtons={<WorkflowHeaderButtons workflow={workflow} />}
    >
      {workflow && (
        <Stack spacing="lg">
          {workflow.description && <Text color="dimmed">{workflow.description}</Text>}
          {!workflow.enabled && (
            <Alert color="gray" title="Disabled">
              This workflow doesn&apos;t start by itself or by hand. Edit it and turn on Enabled to
              use it again.
            </Alert>
          )}
          <Group spacing={6}>
            <Text size="sm" color="dimmed">
              {workflow.schedule
                ? `${triggerSummary({ trigger: workflow.schedule })}.`
                : 'Started by hand or through the API.'}
            </Text>
            {workflow.schedule && workflow.nextFireAt !== null && (
              <Text size="sm" color="dimmed" component="div">
                Next run: <NextFire at={workflow.nextFireAt} dimmed />
              </Text>
            )}
          </Group>
          <WorkflowGraphSection workflow={workflow} />
          {workflow.schedule?.type === 'webhook' && (
            <WebhookPanel id={workflow.expandedFrom ?? workflow.id} starts="this workflow" />
          )}
          <StepList workflow={workflow} />
          <RecentRuns workflow={workflow} />
        </Stack>
      )}
    </Show>
  );
}
