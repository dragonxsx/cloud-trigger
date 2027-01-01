import type { NodeStatusDto } from '../../lib/api';
import { countOf } from '../../lib/format';
import type { GraphEdge, GraphNode } from '../../lib/graph-layout';
import { EDGE_STYLE } from './edges';
import { NODE_STATUS } from './StepNode';

const KIND_NOTE: Partial<Record<GraphNode['kind'], string>> = {
  approval: ' (approval gate)',
  workflow: ' (sub-workflow)',
};

export function graphSummary(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  statuses?: Readonly<Record<string, NodeStatusDto>>,
): string {
  const steps = nodes.map((node) => {
    const status = statuses?.[node.key];
    const kind = KIND_NOTE[node.kind] ?? '';

    return status ? `${node.key}${kind}: ${NODE_STATUS[status].label}` : `${node.key}${kind}`;
  });
  const order = edges.map(
    (edge) => `${edge.to} runs after ${edge.from} ${EDGE_STYLE[edge.on].verb}`,
  );
  const count = countOf(nodes.length, 'step');

  return [`Workflow graph with ${count}: ${steps.join(', ')}.`, ...order.map((s) => `${s}.`)].join(
    ' ',
  );
}
