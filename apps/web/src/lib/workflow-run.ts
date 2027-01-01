import { parentsOf } from '@cloud-trigger/core';

import type { NodeStatusDto, WorkflowRunDto } from './api';

type RunGraph = WorkflowRunDto['graph'];
type RunNode = RunGraph['nodes'][number];
type RunEdge = RunGraph['edges'][number];
type Outcome = RunEdge['on'];
type RunProgress = Readonly<Record<string, { readonly status: NodeStatusDto }>>;

export interface GateRun {
  readonly graph: Pick<RunGraph, 'edges'> & {
    readonly nodes: readonly Pick<RunNode, 'key' | 'kind' | 'label'>[];
  };
  readonly nodes: RunProgress;
}

export interface StepAfterApproval {
  readonly title: string;
  readonly kind: RunNode['kind'];
  readonly waitsFor: readonly { readonly title: string; readonly on: Outcome }[];
}

export const OUTCOME_VERB: Record<Outcome, string> = {
  succeeded: 'succeeds',
  failed: 'fails',
  any: 'finishes',
};

const TERMINAL: ReadonlySet<NodeStatusDto> = new Set([
  'succeeded',
  'failed',
  'skipped',
  'cancelled',
]);

const satisfies = (on: Outcome, status: NodeStatusDto): boolean =>
  (status === 'succeeded' && on !== 'failed') || (status === 'failed' && on !== 'succeeded');

export const stepTitle = (node: Pick<RunNode, 'key' | 'label'>): string => {
  const label = node.label?.trim() ?? '';

  return label === '' ? node.key : label;
};

export const isAwaitingApproval = (run: {
  readonly status: WorkflowRunDto['status'];
  readonly nodes: RunProgress;
}): boolean =>
  run.status === 'running' &&
  Object.values(run.nodes).some((state) => state.status === 'waiting_approval');

export function stepsAfterApproval(run: GateRun, gateKey: string): StepAfterApproval[] {
  const titles = new Map(run.graph.nodes.map((node) => [node.key, stepTitle(node)]));
  const statusOf = (key: string): NodeStatusDto =>
    key === gateKey ? 'succeeded' : (run.nodes[key]?.status ?? 'pending');

  return run.graph.nodes.flatMap((node): StepAfterApproval[] => {
    const parents = parentsOf(run.graph, node.key);
    const blocked = parents.some((edge) => {
      const status = statusOf(edge.from);

      return TERMINAL.has(status) && !satisfies(edge.on, status);
    });
    if (blocked || !parents.some((edge) => edge.from === gateKey)) {
      return [];
    }

    return [
      {
        title: stepTitle(node),
        kind: node.kind,
        waitsFor: parents
          .filter((edge) => !TERMINAL.has(statusOf(edge.from)))
          .map((edge) => ({ title: titles.get(edge.from) ?? edge.from, on: edge.on })),
      },
    ];
  });
}

const describeStep = ({ title, kind, waitsFor }: StepAfterApproval): string => {
  if (waitsFor.length === 0) {
    return kind === 'approval'
      ? `${title} then waits for its own approval.`
      : `${title} starts right away.`;
  }
  const conditions = waitsFor.map((parent) => `${parent.title} ${OUTCOME_VERB[parent.on]}`);

  return `${title} ${kind === 'approval' ? 'asks for approval' : 'starts'} once ${conditions.join(' and ')}.`;
};

export const approvalConsequence = (run: GateRun, gateKey: string): string => {
  const steps = stepsAfterApproval(run, gateKey);

  return steps.length === 0 ? 'No step starts after this gate.' : steps.map(describeStep).join(' ');
};
