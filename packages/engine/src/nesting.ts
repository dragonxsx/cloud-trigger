import {
  MAX_WORKFLOW_DEPTH,
  type ConfigIssue,
  type WorkflowGraph,
  type WorkflowId,
  type WorkflowRepository,
} from '@cloud-trigger/core';

type Nodes = Pick<WorkflowGraph, 'nodes'>;

const subWorkflowIds = ({ nodes }: Nodes): WorkflowId[] =>
  nodes.flatMap((node) => (node.kind === 'workflow' ? [node.workflowId] : []));

interface Nesting {
  readonly containsSelf: boolean;
  readonly depth: number;
}

export async function nestingIssues(
  workflows: WorkflowRepository,
  graph: Nodes,
  self: WorkflowId | undefined,
): Promise<ConfigIssue[]> {
  const known = new Map<WorkflowId, Nesting>();
  const inspect = async (id: WorkflowId, level: number): Promise<Nesting> => {
    if (id === self) {
      return { containsSelf: true, depth: 0 };
    }
    const seen = known.get(id);
    if (seen || level > MAX_WORKFLOW_DEPTH) {
      return seen ?? { containsSelf: false, depth: 0 };
    }
    const workflow = await workflows.get(id);
    let nesting: Nesting = { containsSelf: false, depth: 0 };
    for (const child of workflow ? subWorkflowIds(workflow) : []) {
      const below = await inspect(child, level + 1);
      nesting = {
        containsSelf: nesting.containsSelf || below.containsSelf,
        depth: Math.max(nesting.depth, below.depth + 1),
      };
    }
    known.set(id, nesting);

    return nesting;
  };

  const issues: ConfigIssue[] = [];
  for (const [index, node] of graph.nodes.entries()) {
    if (node.kind !== 'workflow') {
      continue;
    }
    const path = `nodes.${index}.workflowId`;
    if (node.workflowId === self) {
      issues.push({ path, message: 'A workflow cannot contain itself' });
      continue;
    }
    const child = await workflows.get(node.workflowId);
    if (!child) {
      issues.push({ path, message: `Workflow ${node.workflowId} does not exist` });
      continue;
    }
    const { containsSelf, depth } = await inspect(node.workflowId, 1);
    if (containsSelf) {
      issues.push({
        path,
        message: `Creates a cycle: "${child.name}" already contains this workflow`,
      });
    } else if (depth + 1 > MAX_WORKFLOW_DEPTH) {
      issues.push({
        path,
        message: `Workflows can be nested ${MAX_WORKFLOW_DEPTH} levels deep at most`,
      });
    }
  }

  return issues;
}
