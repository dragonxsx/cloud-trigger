import { describe, expect, it } from 'vitest';

import type { JobDto } from '../../lib/api';
import { workflowFromJob } from './expand-job';
import { followerTree, loadFollowers } from './followers';
import { jobDto } from './job-dto.fixture';

const root = jobDto({ name: 'root' });
const after = (name: string, parent: JobDto, on?: string[]) =>
  jobDto({ name, trigger: { type: 'after_job', config: { jobId: parent.id, ...(on && { on }) } } });
const b = after('b', root, ['succeeded', 'failed']);
const c = after('c', root, ['failed']);
const d = after('d', b);
const leads = (...jobs: JobDto[]) => ({ jobs, leadsToWorkflow: false });
const children = new Map([
  [root.id, leads(b, c)],
  [b.id, leads(d)],
]);

describe('followerTree', () => {
  it('turns the after_job tree into held steps with one edge each', () => {
    const { followers, leftOut } = followerTree(root.id, children);
    expect(leftOut).toEqual([]);
    const { nodes, edges } = workflowFromJob({ job: root, followers, addBlankStep: false });
    expect(nodes.slice(1)).toEqual(
      [b, d, c].map((job, index) => ({
        key: `step-${String(index + 2)}`,
        kind: 'job',
        label: job.name,
        jobId: job.id,
        ownTrigger: 'hold',
      })),
    );
    expect(edges).toEqual([
      { from: 'first', to: 'step-2', on: 'any' },
      { from: 'step-2', to: 'step-3', on: 'succeeded' },
      { from: 'first', to: 'step-4', on: 'failed' },
    ]);
  });

  it('keeps the blank step selectable as step-2 when followers come along', () => {
    const { followers } = followerTree(root.id, children);
    const { nodes } = workflowFromJob({ job: root, followers });
    expect(nodes[1]).toMatchObject({ key: 'step-2', kind: 'inline' });
    expect(nodes).toHaveLength(5);
  });

  it('leaves out a branch whole when any job in it would not run today', () => {
    const paused = { ...d, pausedReason: 'Paused by user' };
    const tree = followerTree(root.id, new Map([...children, [b.id, leads(paused)]]));
    expect(tree.followers.map(({ job }) => job.name)).toEqual(['c']);
    expect(tree.leftOut.map((job) => job.name)).toEqual(['b']);
  });
});

describe('followers that start workflows', () => {
  it('stay outside, so those workflows keep starting; the expanded job itself may have some', () => {
    const tree = followerTree(
      root.id,
      new Map([
        [root.id, { jobs: [b, c], leadsToWorkflow: true }],
        [b.id, leads(d)],
        [d.id, { jobs: [], leadsToWorkflow: true }],
      ]),
    );
    expect(tree.followers.map(({ job }) => job.name)).toEqual(['c']);
    expect(tree.leftOut.map((job) => job.name)).toEqual(['b']);
  });
});

describe('loadFollowers', () => {
  it('walks every level, and imports nothing when there are too many', async () => {
    const tree = await loadFollowers(root.id, (id) => Promise.resolve(children.get(id) ?? leads()));
    expect(tree.followers[0]?.followers.map(({ job }) => job.name)).toEqual(['d']);
    const many = Array.from({ length: 91 }, (_, index) => after(`n${String(index)}`, root));
    const capped = await loadFollowers(root.id, (id) =>
      Promise.resolve(leads(...(id === root.id ? many : []))),
    );
    expect(capped).toMatchObject({ followers: [] });
    expect(capped.leftOut).toHaveLength(91);
  });
});
