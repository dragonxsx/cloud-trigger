import { assertNever, topologicalOrder } from '@cloud-trigger/core';

import type { WorkflowSpecDto } from './api';

export type WorkflowStep = WorkflowSpecDto['nodes'][number];
export type StepKind = WorkflowStep['kind'];
export type EdgeOutcome = 'succeeded' | 'failed' | 'any';
export type WorkflowLink = { from: string; to: string; on: EdgeOutcome };

export interface EditableGraph {
  readonly nodes: WorkflowStep[];
  readonly edges: WorkflowLink[];
}

export interface AddedStep {
  readonly graph: EditableGraph;
  readonly key: string;
}

export interface RemovedSteps {
  readonly graph: EditableGraph;
  readonly removedEdges: number;
}

const MAX_KEY_LENGTH = 64;

export const blankInline = (key: string): WorkflowStep => ({
  key,
  kind: 'inline',
  job: {
    input: { type: 'static', config: { format: 'none' } },
    target: { type: 'http', config: { url: 'https://' } },
  },
});

export function blankStep(
  kind: StepKind,
  key: string,
  jobId: string | undefined = '',
): WorkflowStep {
  switch (kind) {
    case 'inline':
      return blankInline(key);
    case 'job':
      return { key, kind: 'job', jobId, ownTrigger: 'hold' };
    case 'approval':
      return { key, kind: 'approval' };
    case 'workflow':
      return { key, kind: 'workflow', workflowId: '' };
    default:
      return assertNever(kind);
  }
}

export const nextKey = (nodes: readonly WorkflowStep[]): string => {
  let index = nodes.length + 1;
  while (nodes.some((node) => node.key === `step-${String(index)}`)) {
    index++;
  }

  return `step-${String(index)}`;
};

const copyKey = (nodes: readonly WorkflowStep[], key: string): string => {
  const taken = new Set(nodes.map((node) => node.key));
  const base = `${key}-copy`.slice(0, MAX_KEY_LENGTH);
  let candidate = base;
  let index = 2;
  while (taken.has(candidate)) {
    const suffix = `-${String(index)}`;
    candidate = `${base.slice(0, MAX_KEY_LENGTH - suffix.length)}${suffix}`;
    index++;
  }

  return candidate;
};

export const pairTaken = (
  edges: readonly WorkflowLink[],
  from: string,
  to: string,
  except: number,
): boolean => edges.some((edge, i) => i !== except && edge.from === from && edge.to === to);

export function canConnect(graph: EditableGraph, from: string, to: string, except = -1): boolean {
  const keys = new Set(graph.nodes.map((node) => node.key));
  if (from === to || !keys.has(from) || !keys.has(to) || pairTaken(graph.edges, from, to, except)) {
    return false;
  }
  const edges = [
    ...graph.edges.filter((_, i) => i !== except),
    { from, to, on: 'succeeded' as const },
  ];

  return (
    topologicalOrder({
      nodes: graph.nodes.map((node) => ({ key: node.key, kind: 'approval' as const })),
      edges,
    }) !== null
  );
}

export function connect(
  graph: EditableGraph,
  from: string,
  to: string,
  on: EdgeOutcome = 'succeeded',
): EditableGraph | undefined {
  return canConnect(graph, from, to)
    ? { nodes: graph.nodes, edges: [...graph.edges, { from, to, on }] }
    : undefined;
}

export function addStep(
  graph: EditableGraph,
  kind: StepKind,
  options: {
    after?: string | undefined;
    before?: string | undefined;
    on?: EdgeOutcome | undefined;
    jobId?: string | undefined;
  } = {},
): AddedStep {
  const key = nextKey(graph.nodes);
  const nodes = [...graph.nodes, blankStep(kind, key, options.jobId)];
  const known = (anchor: string | undefined): anchor is string =>
    anchor !== undefined && graph.nodes.some((node) => node.key === anchor);
  const on = options.on ?? 'succeeded';
  const edges = [
    ...graph.edges,
    ...(known(options.after) ? [{ from: options.after, to: key, on }] : []),
    ...(known(options.before) ? [{ from: key, to: options.before, on }] : []),
  ];

  return { graph: { nodes, edges }, key };
}

export function issueCounts(
  errors: Readonly<Record<string, unknown>>,
  list: 'nodes' | 'edges',
): ReadonlyMap<number, number> {
  const pattern = new RegExp(`^${list}\\.(\\d+)(?:\\.|$)`);
  const counts = new Map<number, number>();
  for (const [path, message] of Object.entries(errors)) {
    const index = pattern.exec(path)?.[1];
    if (index !== undefined && message !== undefined && message !== null && message !== false) {
      counts.set(Number(index), (counts.get(Number(index)) ?? 0) + 1);
    }
  }

  return counts;
}

export function insertOnEdge(
  graph: EditableGraph,
  edgeIndex: number,
  kind: StepKind,
  jobId = '',
): AddedStep | undefined {
  const edge = graph.edges[edgeIndex];
  if (edge === undefined) {
    return undefined;
  }
  const key = nextKey(graph.nodes);
  const edges = graph.edges.flatMap((current, i) =>
    i === edgeIndex
      ? [
          { from: edge.from, to: key, on: edge.on },
          { from: key, to: edge.to, on: 'succeeded' as const },
        ]
      : [current],
  );

  return { graph: { nodes: [...graph.nodes, blankStep(kind, key, jobId)], edges }, key };
}

export function removeSteps(graph: EditableGraph, keys: readonly string[]): RemovedSteps {
  const removed = new Set(keys);
  const edges = graph.edges.filter((edge) => !removed.has(edge.from) && !removed.has(edge.to));

  return {
    graph: { nodes: graph.nodes.filter((node) => !removed.has(node.key)), edges },
    removedEdges: graph.edges.length - edges.length,
  };
}

export function removeEdges(graph: EditableGraph, indexes: readonly number[]): EditableGraph {
  const removed = new Set(indexes);

  return { nodes: graph.nodes, edges: graph.edges.filter((_, i) => !removed.has(i)) };
}

export function updateEdge(
  graph: EditableGraph,
  index: number,
  change: Partial<WorkflowLink>,
): EditableGraph {
  return {
    nodes: graph.nodes,
    edges: graph.edges.map((edge, i) => (i === index ? { ...edge, ...change } : edge)),
  };
}

export function duplicateStep(graph: EditableGraph, key: string): AddedStep | undefined {
  const index = graph.nodes.findIndex((node) => node.key === key);
  const original = graph.nodes[index];
  if (original === undefined) {
    return undefined;
  }
  const copy = { ...structuredClone(original), key: copyKey(graph.nodes, key) };

  return {
    graph: { nodes: graph.nodes.toSpliced(index + 1, 0, copy), edges: graph.edges },
    key: copy.key,
  };
}

export function renameStep(graph: EditableGraph, from: string, to: string): EditableGraph {
  const rename = (key: string) => (key === from ? to : key);

  return {
    nodes: graph.nodes.map((node) => (node.key === from ? { ...node, key: to } : node)),
    edges: graph.edges.map((edge) => ({ ...edge, from: rename(edge.from), to: rename(edge.to) })),
  };
}

export function bridgeAround(graph: EditableGraph, key: string): WorkflowLink | undefined {
  const incoming = graph.edges.filter((edge) => edge.to === key);
  const outgoing = graph.edges.filter((edge) => edge.from === key);
  const [parent] = incoming;
  const [child] = outgoing;
  if (incoming.length !== 1 || outgoing.length !== 1 || !parent || !child) {
    return undefined;
  }

  return { from: parent.from, to: child.to, on: parent.on };
}
