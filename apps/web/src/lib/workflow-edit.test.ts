import { describe, expect, it } from 'vitest';

import {
  type EditableGraph,
  type WorkflowLink,
  addStep,
  bridgeAround,
  canConnect,
  connect,
  duplicateStep,
  insertOnEdge,
  issueCounts,
  nextKey,
  removeEdges,
  removeSteps,
  renameStep,
  updateEdge,
} from './workflow-edit';

const link = (from: string, to: string, on: WorkflowLink['on'] = 'succeeded'): WorkflowLink => ({
  from,
  to,
  on,
});

const chain: EditableGraph = {
  nodes: [
    { key: 'a', kind: 'approval' },
    { key: 'b', kind: 'job', jobId: 'job-1' },
    { key: 'c', kind: 'approval', label: 'Sign off' },
  ],
  edges: [link('a', 'b'), link('b', 'c', 'failed')],
};

describe('workflow graph edits', () => {
  it('picks the next unused step key', () => {
    expect(nextKey([{ key: 'step-2', kind: 'approval' }])).toBe('step-3');
    expect(
      nextKey([
        { key: 'step-2', kind: 'approval' },
        { key: 'step-3', kind: 'approval' },
      ]),
    ).toBe('step-4');
  });

  it('adds a step after another one and links them', () => {
    const { graph, key } = addStep(chain, 'approval', { after: 'c', on: 'any' });

    expect(key).toBe('step-4');
    expect(graph.nodes.at(-1)).toEqual({ key: 'step-4', kind: 'approval' });
    expect(graph.edges.at(-1)).toEqual(link('c', 'step-4', 'any'));
  });

  it('adds an unlinked step when the anchor is unknown', () => {
    const { graph } = addStep(chain, 'job', { after: 'missing', jobId: 'job-9' });

    expect(graph.edges).toEqual(chain.edges);
    expect(graph.nodes.at(-1)).toEqual({
      key: 'step-4',
      kind: 'job',
      jobId: 'job-9',
      ownTrigger: 'hold',
    });
  });

  it('adds a step before another one', () => {
    const { graph } = addStep(chain, 'approval', { before: 'a' });

    expect(graph.edges.at(-1)).toEqual(link('step-4', 'a'));
  });

  it('counts form errors per step or edge index', () => {
    const counts = issueCounts(
      { name: 'Enter a name', 'nodes.1.key': 'bad', 'nodes.1.jobId': 'pick', 'nodes.12': 'x' },
      'nodes',
    );

    expect([...counts]).toEqual([
      [1, 2],
      [12, 1],
    ]);
  });

  it('adds an inline step with a blank http target', () => {
    const { graph } = addStep(chain, 'inline');

    expect(graph.nodes.at(-1)).toMatchObject({ kind: 'inline', job: { target: { type: 'http' } } });
  });

  it('splits an edge around an inserted step', () => {
    const inserted = insertOnEdge(chain, 1, 'approval');

    expect(inserted?.graph.edges).toEqual([
      link('a', 'b'),
      link('b', 'step-4', 'failed'),
      link('step-4', 'c'),
    ]);
    expect(insertOnEdge(chain, 7, 'approval')).toBeUndefined();
  });

  it('removes steps with their edges and counts them', () => {
    const { graph, removedEdges } = removeSteps(chain, ['b']);

    expect(graph.nodes.map((node) => node.key)).toEqual(['a', 'c']);
    expect(graph.edges).toEqual([]);
    expect(removedEdges).toBe(2);
  });

  it('removes edges by index', () => {
    expect(removeEdges(chain, [0]).edges).toEqual([link('b', 'c', 'failed')]);
  });

  it('changes one edge', () => {
    expect(updateEdge(chain, 1, { on: 'any' }).edges[1]).toEqual(link('b', 'c', 'any'));
  });

  it('duplicates a step under a fresh key, next to the original', () => {
    const once = duplicateStep(chain, 'c');
    const twice = once && duplicateStep(once.graph, 'c');

    expect(once?.key).toBe('c-copy');
    expect(once?.graph.nodes.at(-1)).toEqual({
      key: 'c-copy',
      kind: 'approval',
      label: 'Sign off',
    });
    expect(twice?.key).toBe('c-copy-2');
    expect(once?.graph.edges).toEqual(chain.edges);
    expect(duplicateStep(chain, 'missing')).toBeUndefined();
  });

  it('renames a step and the edges that point at it', () => {
    const graph = renameStep(chain, 'b', 'build');

    expect(graph.nodes[1]?.key).toBe('build');
    expect(graph.edges).toEqual([link('a', 'build'), link('build', 'c', 'failed')]);
  });

  it('refuses self, duplicate, unknown and cyclic connections', () => {
    expect(canConnect(chain, 'a', 'a')).toBe(false);
    expect(canConnect(chain, 'a', 'b')).toBe(false);
    expect(canConnect(chain, 'a', 'zzz')).toBe(false);
    expect(canConnect(chain, 'c', 'a')).toBe(false);
    expect(canConnect(chain, 'a', 'c')).toBe(true);
    expect(connect(chain, 'c', 'a')).toBeUndefined();
    expect(connect(chain, 'a', 'c', 'any')?.edges.at(-1)).toEqual(link('a', 'c', 'any'));
  });

  it('allows re-pointing an edge onto its own pair', () => {
    expect(canConnect(chain, 'a', 'b', 0)).toBe(true);
  });

  it('suggests a bridge only around a step with one parent and one child', () => {
    expect(bridgeAround(chain, 'b')).toEqual(link('a', 'c'));
    expect(bridgeAround(chain, 'a')).toBeUndefined();
  });
});
