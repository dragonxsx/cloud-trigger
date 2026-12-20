import { useMantineColorScheme } from '@mantine/core';
import { Background, Controls, ReactFlow, ReactFlowProvider } from '@xyflow/react';

import '@xyflow/react/dist/style.css';
import { type KeyboardEvent, useMemo } from 'react';

import type { NodeStatusDto } from '../lib/api';
import { type GraphEdge, type GraphNode, edgeId, layoutGraph } from '../lib/graph-layout';
import {
  EDGE_STYLE,
  EDGE_TYPES,
  EdgeLegend,
  type FlowEdge,
  flowEdgeStyle,
} from './workflow-canvas/edges';
import { NODE_TYPES, type StepFlowNode, stepAriaLabel } from './workflow-canvas/StepNode';
import { graphSummary } from './workflow-canvas/summary';

interface Props {
  readonly nodes: readonly GraphNode[];
  readonly edges: readonly GraphEdge[];
  readonly statuses?: Readonly<Record<string, NodeStatusDto>>;
  readonly selectedKey?: string | null | undefined;
  readonly onNodeClick?: (key: string) => void;
}

const ACTIVATION_KEYS = new Set(['Enter', ' ']);

const activatedNodeKey = (event: KeyboardEvent<HTMLDivElement>) => {
  const target = event.target;
  if (!ACTIVATION_KEYS.has(event.key) || !(target instanceof HTMLElement)) {
    return undefined;
  }

  return target.classList.contains('react-flow__node') ? target.dataset['id'] : undefined;
};

export function WorkflowGraph({ nodes, edges, statuses, selectedKey, onNodeClick }: Props) {
  const { colorScheme } = useMantineColorScheme();
  const clickable = onNodeClick !== undefined;
  const flow = useMemo(() => {
    const layout = layoutGraph(nodes, edges, statuses);
    const flowNodes: StepFlowNode[] = nodes.map((node) => ({
      id: node.key,
      type: 'step',
      position: layout.positions.get(node.key) ?? { x: 0, y: 0 },
      ariaLabel: stepAriaLabel(node, 0),
      ...(clickable && { ariaRole: 'button' as const }),
      data: {
        node,
        status: statuses?.[node.key],
        issues: 0,
        leaf: false,
        highlighted: node.key === selectedKey,
      },
      style: { cursor: clickable ? 'pointer' : 'default' },
    }));
    const flowEdges: FlowEdge[] = edges.flatMap((edge, index) => {
      const id = edgeId(edge, index);
      const route = layout.routes.get(id);
      if (route === undefined) {
        return [];
      }

      return [
        {
          id,
          type: 'routed',
          source: edge.from,
          target: edge.to,
          data: { ...route, text: EDGE_STYLE[edge.on].label, index, manual: false, invalid: false },
          ...flowEdgeStyle(edge),
        },
      ];
    });
    const height = Math.min(480, Math.max(200, layout.height + 90));
    const shape = [
      nodes.map((node) => node.key).join(','),
      edges.map((edge) => `${edge.from}>${edge.to}`).join(','),
      selectedKey === null || selectedKey === undefined ? 'wide' : 'narrow',
    ].join('|');

    return { flowNodes, flowEdges, height, shape };
  }, [nodes, edges, statuses, clickable, selectedKey]);

  return (
    <figure className="ct-panel" style={{ margin: 0 }}>
      <figcaption className="ct-sr-only">{graphSummary(nodes, edges, statuses)}</figcaption>
      <div
        style={{ height: flow.height }}
        {...(onNodeClick !== undefined && {
          onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
            const key = activatedNodeKey(event);
            if (key !== undefined) {
              event.preventDefault();
              onNodeClick(key);
            }
          },
        })}
      >
        <ReactFlowProvider key={flow.shape}>
          <ReactFlow
            nodes={flow.flowNodes}
            edges={flow.flowEdges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            forceColorMode={colorScheme}
            fitView
            fitViewOptions={{ padding: 24, minZoom: 0.8, maxZoom: 1.1 }}
            minZoom={0.3}
            nodesDraggable={false}
            nodesConnectable={false}
            nodesFocusable={clickable}
            edgesFocusable={false}
            elementsSelectable={false}
            disableKeyboardA11y
            zoomOnScroll={false}
            zoomOnDoubleClick={false}
            preventScrolling={false}
            {...(onNodeClick !== undefined && {
              onNodeClick: (_event, node) => onNodeClick(node.id),
            })}
          >
            <Background gap={16} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </ReactFlowProvider>
      </div>
      <EdgeLegend edges={edges} />
    </figure>
  );
}
