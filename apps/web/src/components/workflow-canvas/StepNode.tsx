import { RUN_STATUS_STYLE } from '@cloud-trigger/core';
import { ActionIcon, Badge, Group, Stack, Text, Tooltip, useMantineTheme } from '@mantine/core';
import {
  IconAlertTriangle,
  IconCopy,
  IconPlus,
  IconTrash,
  IconUserCheck,
} from '@tabler/icons-react';
import { Handle, type Node, type NodeProps, NodeToolbar, Position } from '@xyflow/react';
import { useContext } from 'react';

import type { NodeStatusDto } from '../../lib/api';
import { countOf } from '../../lib/format';
import { type GraphNode, NODE_WIDTH } from '../../lib/graph-layout';
import { AddStepMenu } from './AddStepMenu';
import { useModKey } from './shortcuts';
import { CanvasActionsContext } from './types';

export const NODE_STATUS: Record<NodeStatusDto, { label: string; color: string }> = {
  pending: { label: 'Pending', color: RUN_STATUS_STYLE.skipped.color },
  queued: { label: 'Running', color: RUN_STATUS_STYLE.running.color },
  waiting_approval: { label: 'Awaiting approval', color: RUN_STATUS_STYLE.timed_out.color },
  succeeded: RUN_STATUS_STYLE.succeeded,
  failed: RUN_STATUS_STYLE.failed,
  skipped: RUN_STATUS_STYLE.skipped,
  cancelled: RUN_STATUS_STYLE.cancelled,
};

export const KIND_LABEL: Record<GraphNode['kind'], string> = {
  job: 'Existing job',
  inline: 'Inline job',
  approval: 'Approval',
  workflow: 'Sub-workflow',
};

const APPROVAL_COLOR = RUN_STATUS_STYLE.timed_out.color;
const ISSUE_COLOR = RUN_STATUS_STYLE.failed.color;
const NEUTRAL_COLOR = 'var(--ct-line)';
const NEUTRAL_STATUSES: ReadonlySet<NodeStatusDto> = new Set(['pending', 'skipped', 'cancelled']);
const HIDDEN_HANDLE = { visibility: 'hidden', pointerEvents: 'none' } as const;

export const nodeBorderColor = ({
  issues,
  status,
  approval,
}: {
  readonly issues: number;
  readonly status: NodeStatusDto | undefined;
  readonly approval: boolean;
}): string => {
  if (issues > 0) {
    return ISSUE_COLOR;
  }
  if (status !== undefined) {
    return NEUTRAL_STATUSES.has(status) ? NEUTRAL_COLOR : NODE_STATUS[status].color;
  }

  return approval ? APPROVAL_COLOR : NEUTRAL_COLOR;
};

export function DotBadge({ label, color }: { label: string; color: string }) {
  return (
    <Badge
      variant="dot"
      radius="sm"
      styles={{
        root: {
          textTransform: 'none',
          fontWeight: 600,
          '&::before': { backgroundColor: color },
        },
      }}
    >
      {label}
    </Badge>
  );
}

export function NodeStatusBadge({ status }: { status: NodeStatusDto }) {
  return <DotBadge {...NODE_STATUS[status]} />;
}

export type StepData = {
  readonly node: GraphNode;
  readonly status: NodeStatusDto | undefined;
  readonly issues: number;
  readonly leaf: boolean;
  readonly highlighted: boolean;
};

export type StepFlowNode = Node<StepData, 'step'>;

export const stepAriaLabel = (node: GraphNode, issues: number): string =>
  [
    `Step ${node.key}`,
    KIND_LABEL[node.kind],
    node.label,
    issues > 0 ? countOf(issues, 'issue') : undefined,
  ]
    .filter((part) => part !== undefined && part !== '')
    .join(', ');

function StepToolbar({ id }: { id: string }) {
  const mod = useModKey();
  const actions = useContext(CanvasActionsContext);
  if (actions === null) {
    return null;
  }

  return (
    <Group spacing={4} className="ct-node-toolbar nodrag nopan">
      <Tooltip label={`Duplicate (${mod}+D)`} withinPortal>
        <ActionIcon
          size="sm"
          variant="default"
          aria-label={`Duplicate step ${id}`}
          onClick={() => actions.duplicate(id)}
        >
          <IconCopy size={14} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label="Delete (Del)" withinPortal>
        <ActionIcon
          size="sm"
          variant="default"
          color="red"
          aria-label={`Delete step ${id}`}
          onClick={() => actions.removeStep(id)}
        >
          <IconTrash size={14} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}

export function StepNodeView({ id, data, selected }: NodeProps<StepFlowNode>) {
  const { node, status, issues, leaf, highlighted } = data;
  const actions = useContext(CanvasActionsContext);
  const theme = useMantineTheme();
  const editable = actions !== null;
  const approval = node.kind === 'approval';
  const active = selected || highlighted;
  const ring = theme.fn.rgba(theme.colors[theme.primaryColor]?.[6] ?? '#228be6', 0.5);

  return (
    <div
      style={{
        position: 'relative',
        width: NODE_WIDTH,
        padding: '8px 10px',
        textAlign: 'left',
        color: 'var(--ct-ink)',
        background: approval
          ? `color-mix(in srgb, ${APPROVAL_COLOR} 12%, var(--ct-surface))`
          : 'var(--ct-surface)',
        border: `2px ${approval ? 'dashed' : 'solid'} ${nodeBorderColor({ issues, status, approval })}`,
        borderRadius: 8,
        boxShadow: active ? `0 0 0 3px ${ring}` : undefined,
      }}
    >
      {editable && (
        <NodeToolbar isVisible={selected} position={Position.Top}>
          <StepToolbar id={id} />
        </NodeToolbar>
      )}
      <Handle
        type="target"
        position={Position.Left}
        isConnectable={editable}
        className={editable ? 'ct-handle' : undefined}
        style={editable ? undefined : HIDDEN_HANDLE}
      />
      <Stack spacing={4} align="flex-start">
        <Group spacing={6} noWrap>
          {approval && <IconUserCheck size={14} color={APPROVAL_COLOR} aria-hidden />}
          <Text size="sm" weight={600} className="ct-mono" lineClamp={1}>
            {node.key}
          </Text>
          {issues > 0 && (
            <Tooltip label={`${countOf(issues, 'issue')} to fix`} withinPortal>
              <IconAlertTriangle size={14} color={ISSUE_COLOR} aria-hidden />
            </Tooltip>
          )}
        </Group>
        {approval ? (
          <Badge
            size="xs"
            color="orange"
            variant="light"
            radius="sm"
            sx={(t) =>
              t.colorScheme === 'light' ? { color: t.fn.darken(t.colors.orange[9], 0.3) } : {}
            }
          >
            Approval gate
          </Badge>
        ) : (
          <Text size="xs" style={{ color: 'var(--ct-muted)' }}>
            {KIND_LABEL[node.kind]}
          </Text>
        )}
        {node.label && (
          <Text size="xs" lineClamp={1}>
            {node.label}
          </Text>
        )}
        {status && <NodeStatusBadge status={status} />}
      </Stack>
      <Handle
        type="source"
        position={Position.Right}
        isConnectable={editable}
        className={editable ? 'ct-handle' : undefined}
        style={editable ? undefined : HIDDEN_HANDLE}
      />
      {actions !== null && (
        <AddStepMenu
          label={`Add a step after ${id}`}
          onPick={(kind) => actions.addAfter(id, kind)}
          target={
            <ActionIcon
              size="sm"
              radius="xl"
              variant="default"
              className={`ct-node-add nodrag nopan${leaf ? ' is-leaf' : ''}`}
              aria-label={`Add a step after ${id}`}
            >
              <IconPlus size={14} />
            </ActionIcon>
          }
        />
      )}
    </div>
  );
}

export const NODE_TYPES = { step: StepNodeView };
