import { RUN_STATUS_STYLE } from '@cloud-trigger/core';
import { Alert, Anchor, Button, Group, Stack, Table, Text } from '@mantine/core';
import { CanAccess, useInvalidate, useNavigation, useNotification, useShow } from '@refinedev/core';
import { Show } from '@refinedev/mantine';
import { IconCheck, IconPlayerStop, IconUserCheck, IconX } from '@tabler/icons-react';
import { useMutation } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';

import { confirmAction } from '../../components/confirm';
import { PageHeading, RecordBreadcrumb, backIcon } from '../../components/page-chrome';
import { RecordLoadError } from '../../components/PageState';
import { TableScroll } from '../../components/TableScroll';
import { TimeAgo } from '../../components/TimeAgo';
import { usePageTitle } from '../../components/usePageTitle';
import {
  DetailHeader,
  GraphInspectorLayout,
} from '../../components/workflow-canvas/GraphInspectorLayout';
import { DotBadge, KIND_LABEL, NodeStatusBadge } from '../../components/workflow-canvas/StepNode';
import { useCanvasSelection } from '../../components/workflow-canvas/use-canvas-selection';
import { WorkflowGraph } from '../../components/WorkflowGraph';
import { type WorkflowRunDto, client } from '../../lib/api';
import { useNow } from '../../lib/clock';
import { notifyError } from '../../lib/errors';
import { approvalDeadline, countOf, dateTime } from '../../lib/format';
import { approvalConsequence, isAwaitingApproval, stepTitle } from '../../lib/workflow-run';

const RUN_STATUS: Record<WorkflowRunDto['status'], { label: string; color: string }> = {
  running: RUN_STATUS_STYLE.running,
  succeeded: RUN_STATUS_STYLE.succeeded,
  failed: RUN_STATUS_STYLE.failed,
  cancelled: RUN_STATUS_STYLE.cancelled,
};

export const RUN_REASON: Record<WorkflowRunDto['reason'], string> = {
  manual: 'Started by hand',
  scheduled: 'Schedule',
  event: 'Event',
  chained: 'After another run',
  workflow: 'Sub-workflow step',
};

export function WorkflowRunBadge({ run }: { run: Pick<WorkflowRunDto, 'status' | 'nodes'> }) {
  return isAwaitingApproval(run) ? (
    <NodeStatusBadge status="waiting_approval" />
  ) : (
    <DotBadge {...RUN_STATUS[run.status]} />
  );
}

function ApprovalDeadline({ at }: { at: string }) {
  const now = useNow();

  return (
    <span title={dateTime(at)}>
      {approvalDeadline(at, now)}
      <span className="ct-sr-only">, deadline {dateTime(at)}</span>
    </span>
  );
}

const useInvalidateRun = () => {
  const invalidate = useInvalidate();

  return (id: string) =>
    invalidate({ resource: 'workflow-runs', invalidates: ['detail', 'list'], id });
};

function Decision({
  run,
  node,
}: {
  run: WorkflowRunDto;
  node: WorkflowRunDto['graph']['nodes'][number];
}) {
  const title = stepTitle(node);
  const invalidateRun = useInvalidateRun();
  const { open } = useNotification();
  const decide = useMutation({
    mutationFn: (approved: boolean) =>
      approved
        ? client.workflowRuns.approve({ id: run.id, node: node.key })
        : client.workflowRuns.reject({ id: run.id, node: node.key }),
    onSuccess: async (_next, approved) => {
      open?.({ type: 'success', message: approved ? `Approved ${title}` : `Rejected ${title}` });
      await invalidateRun(run.id);
    },
    onError: (e) => notifyError('Could not record the decision', e),
  });
  const deciding = (approved: boolean) => decide.isPending && decide.variables === approved;

  return (
    <CanAccess resource="workflows" action="run">
      <Group spacing="xs" noWrap>
        <Button
          size="sm"
          color="green"
          leftIcon={<IconCheck size={16} />}
          loading={deciding(true)}
          disabled={deciding(false)}
          onClick={() =>
            void confirmAction({
              title: `Approve ${title}?`,
              message: `${approvalConsequence(run, node.key)} You can’t undo this.`,
              confirmLabel: 'Approve',
              cancelLabel: 'Go back',
              danger: false,
              onConfirm: () => decide.mutate(true),
            })
          }
        >
          Approve
        </Button>
        <Button
          size="sm"
          color="red"
          variant="light"
          leftIcon={<IconX size={16} />}
          loading={deciding(false)}
          disabled={deciding(true)}
          onClick={() =>
            void confirmAction({
              title: `Reject ${title}?`,
              message: 'The gate fails, so steps that need it to succeed won’t run.',
              confirmLabel: 'Reject',
              cancelLabel: 'Go back',
              onConfirm: () => decide.mutate(false),
            })
          }
        >
          Reject
        </Button>
      </Group>
    </CanAccess>
  );
}

function PendingApprovals({ run }: { run: WorkflowRunDto }) {
  if (run.status !== 'running') {
    return null;
  }
  const gates = run.graph.nodes.filter(
    (node) => run.nodes[node.key]?.status === 'waiting_approval',
  );
  if (gates.length === 0) {
    return null;
  }

  return (
    <Alert
      color="orange"
      icon={<IconUserCheck size={18} />}
      title={
        gates.length === 1
          ? 'Waiting for approval'
          : `${countOf(gates.length, 'gate')} waiting for approval`
      }
    >
      <Stack spacing="sm">
        <Text size="sm">Someone with write access has to approve or reject each gate.</Text>
        {gates.map((node) => {
          const deadline = run.nodes[node.key]?.deadline;

          return (
            <Group key={node.key} position="apart" spacing="sm">
              <div>
                <Text size="sm" weight={600} className="ct-mono">
                  {node.key}
                </Text>
                {node.label && <Text size="sm">{node.label}</Text>}
                {deadline && (
                  <Text size="xs">
                    <ApprovalDeadline at={deadline} />
                  </Text>
                )}
              </div>
              <Decision run={run} node={node} />
            </Group>
          );
        })}
      </Stack>
    </Alert>
  );
}

function CancelButton({ run }: { run: WorkflowRunDto | undefined }) {
  return run?.status === 'running' ? <CancelRunButton run={run} /> : null;
}

function CancelRunButton({ run }: { run: WorkflowRunDto }) {
  const invalidateRun = useInvalidateRun();
  const { open } = useNotification();
  const cancel = useMutation({
    mutationFn: () => client.workflowRuns.cancel({ id: run.id }),
    onSuccess: async () => {
      open?.({ type: 'success', message: 'Workflow run cancelled' });
      await invalidateRun(run.id);
    },
    onError: (e) => notifyError('Could not cancel the workflow', e),
  });

  return (
    <CanAccess resource="workflows" action="run">
      <Button
        color="red"
        variant="light"
        leftIcon={<IconPlayerStop size={16} />}
        loading={cancel.isPending}
        onClick={() =>
          void confirmAction({
            title: 'Cancel this run?',
            message: 'Running steps are cancelled and the remaining steps don’t start.',
            confirmLabel: 'Cancel run',
            cancelLabel: 'Keep running',
            onConfirm: () => cancel.mutate(),
          })
        }
      >
        Cancel run
      </Button>
    </CanAccess>
  );
}

function StepRunLink({ state }: { state: WorkflowRunDto['nodes'][string] }) {
  const { showUrl } = useNavigation();
  if (state.runId !== null) {
    return (
      <Anchor component={Link} to={showUrl('runs', state.runId)} size="sm">
        Open job run
      </Anchor>
    );
  }

  return state.workflowRunId === null ? null : (
    <Anchor component={Link} to={showUrl('workflow-runs', state.workflowRunId)} size="sm">
      Open workflow run
    </Anchor>
  );
}

function StartedBy({ run }: { run: WorkflowRunDto }) {
  const { showUrl } = useNavigation();
  if (run.parentNode !== null) {
    return (
      <Text size="sm">
        Runs as the step <span className="ct-mono">{run.parentNode.node}</span> of{' '}
        <Anchor component={Link} to={showUrl('workflow-runs', run.parentNode.runId)}>
          another workflow run
        </Anchor>
        .
      </Text>
    );
  }
  if (run.parent !== null) {
    return (
      <Text size="sm">
        Started after{' '}
        <Anchor component={Link} to={showUrl('runs', run.parent.runId)}>
          a run of {run.parent.jobName}
        </Anchor>
        .
      </Text>
    );
  }
  if (run.parentWorkflow !== null) {
    return (
      <Text size="sm">
        Started after{' '}
        <Anchor component={Link} to={showUrl('workflow-runs', run.parentWorkflow.workflowRunId)}>
          a run of {run.parentWorkflow.workflowName}
        </Anchor>
        .
      </Text>
    );
  }
  if (run.event === null) {
    return null;
  }

  return (
    <Text size="sm">
      Started by {run.event.source} delivery <span className="ct-mono">{run.event.id}</span>. Its
      payload is on the runs of the first steps.
    </Text>
  );
}

function RunStepDetails({
  run,
  stepKey,
  onClose,
}: {
  run: WorkflowRunDto;
  stepKey: string;
  onClose: () => void;
}) {
  const node = run.graph.nodes.find((candidate) => candidate.key === stepKey);
  const state = run.nodes[stepKey];
  if (node === undefined) {
    return null;
  }
  const incoming = run.graph.edges.filter((edge) => edge.to === node.key);

  return (
    <Stack spacing="sm">
      <DetailHeader title={node.key} subtitle={KIND_LABEL[node.kind]} onClose={onClose} />
      {node.label && <Text size="sm">{node.label}</Text>}
      {state && (
        <Group spacing="xs">
          <NodeStatusBadge status={state.status} />
          {state.finishedAt && (
            <Text size="sm" color="dimmed">
              finished <TimeAgo at={state.finishedAt} />
            </Text>
          )}
        </Group>
      )}
      {state?.reason && <Text size="sm">{state.reason}</Text>}
      {state?.decidedBy && <Text size="sm">Decided by {state.decidedBy}</Text>}
      {state?.deadline && state.status === 'waiting_approval' && (
        <Text size="sm">
          <ApprovalDeadline at={state.deadline} />
        </Text>
      )}
      {state && <StepRunLink state={state} />}
      <Text size="sm" color="dimmed">
        {incoming.length === 0
          ? 'Started with the workflow.'
          : `Waits for ${incoming.map((edge) => edge.from).join(', ')}.`}
      </Text>
      {run.status === 'running' && state?.status === 'waiting_approval' && (
        <Decision run={run} node={node} />
      )}
    </Stack>
  );
}

function RunGraphSection({
  run,
  statuses,
}: {
  run: WorkflowRunDto;
  statuses: Record<string, WorkflowRunDto['nodes'][string]['status']>;
}) {
  const [selection, select] = useCanvasSelection(run.graph);
  const selectedKey = selection?.type === 'node' ? selection.key : null;

  return (
    <GraphInspectorLayout
      label="Step details"
      selectedKey={selectedKey}
      graph={
        <WorkflowGraph
          nodes={run.graph.nodes}
          edges={run.graph.edges}
          statuses={statuses}
          selectedKey={selectedKey}
          onNodeClick={(key) => select(key === selectedKey ? null : { type: 'node', key })}
        />
      }
      panel={
        selectedKey === null ? null : (
          <RunStepDetails run={run} stepKey={selectedKey} onClose={() => select(null)} />
        )
      }
    />
  );
}

export function WorkflowRunShow() {
  const { id = '' } = useParams();
  const { showUrl } = useNavigation();
  const { query } = useShow<WorkflowRunDto>({
    resource: 'workflow-runs',
    id,
    errorNotification: false,
    queryOptions: {
      refetchInterval: (q) => (q.state.data?.data.status === 'running' ? 2_000 : false),
    },
  });
  const run = query.data?.data;
  usePageTitle(run ? `${run.workflowName} run` : undefined, 'Workflows');
  const statuses = run
    ? Object.fromEntries(Object.entries(run.nodes).map(([key, state]) => [key, state.status]))
    : {};

  if (query.isError) {
    return (
      <RecordLoadError
        error={query.error}
        onRetry={() => void query.refetch()}
        resource="Workflow run"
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
          trail={[
            { label: 'Workflows', to: '/workflows' },
            ...(run ? [{ label: run.workflowName, to: showUrl('workflows', run.workflowId) }] : []),
          ]}
          current={run ? `Run ${dateTime(run.startedAt)}` : 'Workflow run'}
        />
      }
      title={<PageHeading>{run ? `${run.workflowName} run` : 'Workflow run'}</PageHeading>}
      resource="workflows"
      canEdit={false}
      canDelete={false}
      headerButtons={<CancelButton run={run} />}
    >
      {run && (
        <Stack spacing="lg">
          <Group spacing="sm">
            <WorkflowRunBadge run={run} />
            <Text size="sm" color="dimmed">
              {RUN_REASON[run.reason]} · started {dateTime(run.startedAt)}
              {run.finishedAt !== null && (
                <>
                  {' · finished '}
                  <TimeAgo at={run.finishedAt} />
                </>
              )}
            </Text>
            <Anchor component={Link} to={showUrl('workflows', run.workflowId)} size="sm">
              Open workflow
            </Anchor>
          </Group>
          <StartedBy run={run} />
          <PendingApprovals run={run} />
          <RunGraphSection run={run} statuses={statuses} />
          <div className="ct-panel">
            <TableScroll label="Steps">
              <Table verticalSpacing="xs" fontSize="sm" className="ct-table" miw={520}>
                <thead>
                  <tr>
                    <th className="ct-pin ct-pin-name">Step</th>
                    <th>Status</th>
                    <th>Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {run.graph.nodes.map((node) => {
                    const state = run.nodes[node.key];

                    return (
                      <tr key={node.key}>
                        <td className="ct-mono ct-pin ct-pin-name">{node.key}</td>
                        <td>{state ? <NodeStatusBadge status={state.status} /> : '—'}</td>
                        <td>
                          <Group spacing={6}>
                            {state && <StepRunLink state={state} />}
                            <Text size="sm" color="dimmed">
                              {[
                                state?.reason,
                                state?.decidedBy ? `by ${state.decidedBy}` : undefined,
                              ]
                                .filter((part) => part !== undefined && part !== null)
                                .join(' · ')}
                            </Text>
                            {state?.deadline && state.status === 'waiting_approval' && (
                              <Text size="sm" color="dimmed">
                                <ApprovalDeadline at={state.deadline} />
                              </Text>
                            )}
                          </Group>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </TableScroll>
          </div>
        </Stack>
      )}
    </Show>
  );
}
