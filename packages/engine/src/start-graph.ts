import {
  type ConfigIssue,
  JobId,
  type JobRepository,
  type Result,
  type UpstreamRef,
  WorkflowId,
  type WorkflowRepository,
  err,
  ok,
} from '@cloud-trigger/core';

export interface StartGraphDeps {
  readonly jobs: JobRepository;
  readonly workflows?: WorkflowRepository | undefined;
}

export interface Upstream {
  readonly upstreamJobIds: readonly JobId[];
  readonly upstreamWorkflowIds: readonly WorkflowId[];
}

interface Starter {
  readonly name: string;
  readonly upstream: readonly string[];
}

export class StartGraph {
  constructor(private readonly deps: StartGraphDeps) {}

  async #job(id: string): Promise<Starter | undefined> {
    const parsed = JobId.safeParse(id);
    const job = parsed.success ? await this.deps.jobs.get(parsed.data) : undefined;

    return (
      job && {
        name: job.name,
        upstream: [
          ...job.upstreamJobIds,
          ...job.upstreamWorkflowIds,
          ...(job.workflowId === null ? [] : [job.workflowId]),
        ],
      }
    );
  }

  async #workflow(id: string): Promise<Starter | undefined> {
    const parsed = WorkflowId.safeParse(id);
    const workflow = parsed.success ? await this.deps.workflows?.get(parsed.data) : undefined;

    return (
      workflow && {
        name: workflow.name,
        upstream: [...workflow.upstreamJobIds, ...workflow.upstreamWorkflowIds],
      }
    );
  }

  async #leadsTo(from: Starter, targets: ReadonlySet<string>): Promise<boolean> {
    const seen = new Set<string>();
    const stack = [...from.upstream];
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
      if (targets.has(id)) {
        return true;
      }
      if (!seen.has(id)) {
        seen.add(id);
        const next = (await this.#job(id)) ?? (await this.#workflow(id));
        stack.push(...(next?.upstream ?? []));
      }
    }

    return false;
  }

  async check(
    refs: readonly UpstreamRef[],
    self: { readonly noun: 'job' | 'workflow'; readonly ids: readonly string[] },
    prefix: string,
  ): Promise<Result<Upstream, ConfigIssue[]>> {
    const issues: ConfigIssue[] = [];
    const upstreamJobIds: JobId[] = [];
    const upstreamWorkflowIds: WorkflowId[] = [];
    const own = new Set(self.ids);
    for (const ref of refs) {
      const isJob = 'jobId' in ref;
      const id = isJob ? ref.jobId : ref.workflowId;
      const path = `${prefix}.${ref.path}`;
      const noun = isJob ? 'Job' : 'Workflow';
      const parsed = (isJob ? JobId : WorkflowId).safeParse(id);
      if (!parsed.success) {
        issues.push({ path, message: `Not a ${noun.toLowerCase()} id` });
        continue;
      }
      if (own.has(id)) {
        issues.push({ path, message: `A ${self.noun} cannot run after itself` });
        continue;
      }
      const upstream = isJob ? await this.#job(id) : await this.#workflow(id);
      if (!upstream) {
        issues.push({ path, message: `${noun} ${id} does not exist` });
      } else if (await this.#leadsTo(upstream, own)) {
        issues.push({
          path,
          message: `Creates a cycle: "${upstream.name}" already runs after this ${self.noun}`,
        });
      } else if (isJob) {
        upstreamJobIds.push(JobId.parse(id));
      } else {
        upstreamWorkflowIds.push(WorkflowId.parse(id));
      }
    }

    return issues.length === 0 ? ok({ upstreamJobIds, upstreamWorkflowIds }) : err(issues);
  }
}
