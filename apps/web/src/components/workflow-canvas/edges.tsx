import { RUN_STATUS_STYLE } from '@cloud-trigger/core';
import { ActionIcon, Group, Text } from '@mantine/core';
import { IconPlus, IconX } from '@tabler/icons-react';
import {
  BaseEdge,
  type Edge,
  EdgeLabelRenderer,
  type EdgeProps,
  MarkerType,
  getBezierPath,
} from '@xyflow/react';
import { useContext } from 'react';

import { type EdgeRoute, type GraphEdge, routedPath } from '../../lib/graph-layout';
import { OUTCOME_VERB } from '../../lib/workflow-run';
import { AddStepMenu } from './AddStepMenu';
import { CanvasActionsContext } from './types';

export const EDGE_STYLE: Record<
  GraphEdge['on'],
  { color: string; dash: string | undefined; label: string; verb: string }
> = {
  succeeded: {
    color: RUN_STATUS_STYLE.succeeded.color,
    dash: undefined,
    label: 'on success',
    verb: OUTCOME_VERB.succeeded,
  },
  failed: {
    color: RUN_STATUS_STYLE.failed.color,
    dash: '7 4',
    label: 'on failure',
    verb: OUTCOME_VERB.failed,
  },
  any: {
    color: RUN_STATUS_STYLE.cancelled.color,
    dash: '2 4',
    label: 'always',
    verb: OUTCOME_VERB.any,
  },
};

export type FlowEdgeData = EdgeRoute & {
  readonly text: string;
  readonly index: number;
  readonly manual: boolean;
  readonly invalid: boolean;
};

export type FlowEdge = Edge<FlowEdgeData, 'routed'>;

export function flowEdgeStyle(edge: GraphEdge) {
  const style = EDGE_STYLE[edge.on];

  return {
    markerEnd: { type: MarkerType.ArrowClosed, color: style.color },
    style: {
      stroke: style.color,
      strokeWidth: 2,
      ...(style.dash !== undefined && { strokeDasharray: style.dash }),
    },
  };
}

function EdgeActions({ index, from, to }: { index: number; from: string; to: string }) {
  const actions = useContext(CanvasActionsContext);
  if (actions === null) {
    return null;
  }

  return (
    <Group spacing={2} noWrap className="ct-edge-actions">
      <AddStepMenu
        label={`Insert a step between ${from} and ${to}`}
        onPick={(kind) => actions.insertOnEdge(index, kind)}
        target={
          <ActionIcon
            size="xs"
            variant="default"
            aria-label={`Insert a step between ${from} and ${to}`}
          >
            <IconPlus size={12} />
          </ActionIcon>
        }
      />
      <ActionIcon
        size="xs"
        variant="default"
        color="red"
        aria-label={`Remove the edge from ${from} to ${to}`}
        onClick={() => actions.removeEdge(index)}
      >
        <IconX size={12} />
      </ActionIcon>
    </Group>
  );
}

export function RoutedEdgeView({
  source,
  target,
  sourceX,
  sourceY,
  sourcePosition,
  targetX,
  targetY,
  targetPosition,
  data,
  markerEnd,
  style,
  selected,
}: EdgeProps<FlowEdge>) {
  const actions = useContext(CanvasActionsContext);
  const [bezier, bezierX, bezierY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });
  const routed = data !== undefined && !data.manual;
  const path = routed
    ? routedPath({ x: sourceX, y: sourceY }, data.bends, { x: targetX, y: targetY })
    : bezier;
  const label = routed ? data.label : { x: bezierX, y: bezierY };

  if (actions === null || data === undefined) {
    return (
      <BaseEdge
        path={path}
        {...(markerEnd !== undefined && { markerEnd })}
        {...(style !== undefined && { style })}
        {...(data !== undefined && { label: data.text, labelX: label.x, labelY: label.y })}
        labelStyle={{ fill: 'var(--ct-ink)', fontSize: 12 }}
        labelBgStyle={{ fill: 'var(--ct-surface)' }}
        labelBgPadding={[4, 2]}
        labelBgBorderRadius={4}
      />
    );
  }

  return (
    <>
      <BaseEdge
        path={path}
        interactionWidth={24}
        {...(markerEnd !== undefined && { markerEnd })}
        {...(style !== undefined && { style })}
      />
      <EdgeLabelRenderer>
        <div
          className={`ct-edge-label nodrag nopan${selected === true ? ' is-selected' : ''}${data.invalid ? ' is-invalid' : ''}`}
          style={{
            transform: `translate(-50%, -50%) translate(${String(label.x)}px, ${String(label.y)}px)`,
          }}
        >
          <Text
            component="button"
            type="button"
            size="xs"
            className="ct-edge-text"
            aria-label={`Edit the edge from ${source} to ${target}, runs ${data.text}`}
            onClick={() => actions.selectEdge(data.index)}
          >
            {data.text}
          </Text>
          <EdgeActions index={data.index} from={source} to={target} />
        </div>
      </EdgeLabelRenderer>
    </>
  );
}

export const EDGE_TYPES = { routed: RoutedEdgeView };

export function EdgeLegend({ edges }: { edges: readonly GraphEdge[] }) {
  const present = (['succeeded', 'failed', 'any'] as const).filter((on) =>
    edges.some((edge) => edge.on === on),
  );
  if (present.length === 0) {
    return null;
  }

  return (
    <Group spacing="md" px="sm" pb="xs" aria-hidden>
      {present.map((on) => (
        <Group key={on} spacing={6} noWrap>
          <svg width={28} height={8} aria-hidden>
            <line
              x1={0}
              y1={4}
              x2={28}
              y2={4}
              stroke={EDGE_STYLE[on].color}
              strokeWidth={2}
              strokeDasharray={EDGE_STYLE[on].dash}
            />
          </svg>
          <Text size="xs" style={{ color: 'var(--ct-muted)' }}>
            Runs {EDGE_STYLE[on].label}
          </Text>
        </Group>
      ))}
    </Group>
  );
}
