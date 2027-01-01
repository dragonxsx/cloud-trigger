import type { JobDto } from '../../lib/api';
import { AfterJobOutcomes } from '../../lib/chaining';
import { type EdgeOutcome, type EditableGraph, addStep } from '../../lib/workflow-edit';

const MAX_FOLLOWERS = 90;
const MAX_LABEL = 100;

export interface Follower {
  readonly job: JobDto;
  readonly on: EdgeOutcome;
  readonly followers: readonly Follower[];
}

export interface FollowerTree {
  readonly followers: readonly Follower[];
  readonly leftOut: readonly JobDto[];
}

export interface Following {
  readonly jobs: readonly JobDto[];
  readonly leadsToWorkflow: boolean;
}

export type FollowingByJob = ReadonlyMap<string, Following>;

const edgeOutcome = (job: JobDto): EdgeOutcome | undefined => {
  const outcomes = AfterJobOutcomes.safeParse(job.trigger);
  if (!outcomes.success) {
    return undefined;
  }
  const { on } = outcomes.data.config;
  if (on.includes('any') || (on.includes('succeeded') && on.includes('failed'))) {
    return 'any';
  }

  return on.includes('failed') ? 'failed' : 'succeeded';
};

const runsFreely = (job: JobDto): boolean =>
  job.enabled && job.pausedReason === null && job.workflowId === null && job.heldBy.length === 0;

const wholeSubtree = (job: JobDto, following: FollowingByJob): Follower | undefined => {
  const on = edgeOutcome(job);
  const next = following.get(job.id);
  if (on === undefined || !runsFreely(job) || next?.leadsToWorkflow === true) {
    return undefined;
  }
  const own = next?.jobs ?? [];
  const followers = own.flatMap((child) => wholeSubtree(child, following) ?? []);

  return followers.length === own.length ? { job, on, followers } : undefined;
};

export function followerTree(rootId: string, following: FollowingByJob): FollowerTree {
  const own = following.get(rootId)?.jobs ?? [];
  const followers = own.flatMap((job) => wholeSubtree(job, following) ?? []);
  const taken = new Set(followers.map(({ job }) => job.id));

  return { followers, leftOut: own.filter((job) => !taken.has(job.id)) };
}

export async function loadFollowers(
  rootId: JobDto['id'],
  followingOf: (id: JobDto['id']) => Promise<Following>,
): Promise<FollowerTree> {
  const following = new Map<string, Following>();
  let level: JobDto['id'][] = [rootId];
  let found = 0;
  while (level.length > 0 && found <= MAX_FOLLOWERS) {
    const loaded = await Promise.all(
      level.map(async (id) => ({ id, next: await followingOf(id) })),
    );
    for (const { id, next } of loaded) {
      following.set(id, next);
    }
    level = loaded.flatMap(({ next }) => next.jobs.map((job) => job.id));
    found += level.length;
  }

  return found > MAX_FOLLOWERS
    ? { followers: [], leftOut: following.get(rootId)?.jobs ?? [] }
    : followerTree(rootId, following);
}

export function addFollowers(
  graph: EditableGraph,
  after: string,
  followers: readonly Follower[],
): EditableGraph {
  return followers.reduce((current, { job, on, followers: next }) => {
    const added = addStep(current, 'job', { after, on, jobId: job.id });
    const labelled = {
      ...added.graph,
      nodes: added.graph.nodes.map((node) =>
        node.key === added.key ? { ...node, label: job.name.slice(0, MAX_LABEL) } : node,
      ),
    };

    return addFollowers(labelled, added.key, next);
  }, graph);
}
