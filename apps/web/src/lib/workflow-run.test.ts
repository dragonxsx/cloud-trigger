import { describe, expect, it } from 'vitest';

import type { NodeStatusDto } from './api';
import {
  type GateRun,
  approvalConsequence,
  isAwaitingApproval,
  stepTitle,
  stepsAfterApproval,
} from './workflow-run';

type Edge = GateRun['graph']['edges'][number];
type Node = GateRun['graph']['nodes'][number];

const inline = (key: string, label?: string): Node => ({
  key,
  kind: 'inline',
  ...(label !== undefined && { label }),
});
const gate = (key: string, label?: string): Node => ({
  key,
  kind: 'approval',
  ...(label !== undefined && { label }),
});
const edge = (from: string, to: string, on: Edge['on'] = 'succeeded'): Edge => ({ from, to, on });
const runOf = (
  nodes: readonly Node[],
  edges: Edge[],
  statuses: Readonly<Record<string, NodeStatusDto>> = {},
): GateRun => ({
  graph: { nodes, edges },
  nodes: Object.fromEntries(
    nodes.map((node) => [node.key, { status: statuses[node.key] ?? 'pending' }]),
  ),
});

describe('stepTitle', () => {
  it('uses the label, and the key when the label is missing or blank', () => {
    expect(stepTitle({ key: 'approve', label: 'Finance approval' })).toBe('Finance approval');
    expect(stepTitle({ key: 'approve' })).toBe('approve');
    expect(stepTitle({ key: 'approve', label: '' })).toBe('approve');
    expect(stepTitle({ key: 'approve', label: '  ' })).toBe('approve');
  });
});

describe('isAwaitingApproval', () => {
  it('is true while a running run has a waiting gate, even beside a running step', () => {
    expect(
      isAwaitingApproval({
        status: 'running',
        nodes: { approve: { status: 'waiting_approval' }, check: { status: 'queued' } },
      }),
    ).toBe(true);
  });

  it('is false without a waiting gate or once the run has ended', () => {
    expect(isAwaitingApproval({ status: 'running', nodes: { a: { status: 'queued' } } })).toBe(
      false,
    );
    for (const status of ['succeeded', 'failed', 'cancelled'] as const) {
      expect(isAwaitingApproval({ status, nodes: { a: { status: 'waiting_approval' } } })).toBe(
        false,
      );
    }
  });
});

describe('stepsAfterApproval', () => {
  it('lists the next steps and leaves out those that only follow a rejection', () => {
    const run = runOf(
      [gate('approve'), inline('publish', 'Publish prices'), inline('log'), inline('alert')],
      [
        edge('approve', 'publish'),
        edge('approve', 'log', 'any'),
        edge('approve', 'alert', 'failed'),
        edge('publish', 'alert', 'any'),
      ],
    );

    expect(stepsAfterApproval(run, 'approve')).toEqual([
      { title: 'Publish prices', kind: 'inline', waitsFor: [] },
      { title: 'log', kind: 'inline', waitsFor: [] },
    ]);
  });

  it('names the other parents a join still waits for', () => {
    const run = runOf(
      [gate('approve'), inline('stock', 'Check stock'), inline('done'), inline('publish')],
      [edge('approve', 'publish'), edge('stock', 'publish', 'any'), edge('done', 'publish')],
      { stock: 'queued', done: 'succeeded' },
    );

    expect(stepsAfterApproval(run, 'approve')).toEqual([
      {
        title: 'publish',
        kind: 'inline',
        waitsFor: [{ title: 'Check stock', on: 'any' }],
      },
    ]);
  });

  it('drops a join that will be skipped, even while another parent is pending', () => {
    const run = runOf(
      [gate('approve'), inline('stock'), inline('slow'), inline('publish')],
      [edge('approve', 'publish'), edge('stock', 'publish'), edge('slow', 'publish')],
      { stock: 'failed', slow: 'queued' },
    );

    expect(stepsAfterApproval(run, 'approve')).toEqual([]);
  });
});

describe('approvalConsequence', () => {
  it('says what starts, what waits and what asks for another approval', () => {
    const run = runOf(
      [
        gate('approve'),
        inline('publish', 'Publish prices'),
        gate('legal', 'Legal approval'),
        inline('stock', 'Check stock'),
        inline('ship'),
      ],
      [
        edge('approve', 'publish'),
        edge('approve', 'legal'),
        edge('approve', 'ship'),
        edge('stock', 'ship', 'failed'),
      ],
      { stock: 'queued' },
    );

    expect(approvalConsequence(run, 'approve')).toBe(
      'Publish prices starts right away. Legal approval then waits for its own approval. ship starts once Check stock fails.',
    );
  });

  it('says so when nothing follows the gate', () => {
    expect(approvalConsequence(runOf([gate('approve')], []), 'approve')).toBe(
      'No step starts after this gate.',
    );
  });
});
