# Design: jobs as simplified workflows

Status: **accepted** · Date: 2027-01-01. Read `docs/conventions.md` first.

This is a design record of a product validation. It does not change runtime behaviour. Where it and the code disagree about what exists today, the code wins. Implemented DAG workflows remain described in [design-workflows.md](design-workflows.md).

## Verdict

Accept the UX idea: people start with the easy job form, then expand into the existing workflow canvas when they need several steps, branches, or an approval.

Keep the execution model: jobs execute, workflows orchestrate. A job stays a job in storage, the API, YAML, MCP, badges, and the calendar.

Defer rewriting every job into a workflow record. A one-step workflow cannot do what a job can do today.

Accept workflow-to-workflow composition as a later engine feature, after workflows can start from the same events as jobs. The first composition step waits for the child workflow to finish, and it rejects cycles.

## What exists today

A job is one trigger, payload, target, notifications, and a policy patch (`packages/core/src/domain/job.ts`). Triggers include cron, interval, once, rrule, manual, after another job, webhook, and queue consumers.

A workflow is a DAG of steps with outcome edges, optional approval gates, and an optional time schedule (`packages/core/src/domain/workflow.ts`). `WorkflowService` rejects event schedules with “Workflows need a time-based trigger.”

Inline workflow steps become real jobs with `workflowId` set and a `manual` trigger. The worker still runs jobs. That reuse is the existing support for the idea: every job node already executes as an ordinary run.

```mermaid
flowchart LR
  subgraph job [Job]
    trigger[Trigger]
    target[Target]
    policy[Retries overlap SLA]
  end
  subgraph workflow [Workflow]
    schedule[Optional time schedule]
    graph[DAG of steps]
  end
  graph --> inline[Inline job owned by the workflow]
  graph --> existing[Existing job]
  inline --> worker[Worker runs a Job]
  existing --> worker
  job --> worker
```

## Claim: start with the easy job UI

This holds. `/jobs/create` already uses the short job form (`apps/web/src/pages/jobs/form.tsx`). Name, When it runs, Upcoming runs, and Where it goes stay visible. Details, payload, notifications, and reliability stay collapsed until they have values or errors. A new job defaults to cron plus HTTP POST (`blankJob` in `apps/web/src/pages/jobs/job-values.ts`).

Jobs also own the operator surfaces people need after create: health, SLA, explain, backfill, YAML, badges, iCal, the failed-runs inbox, and most MCP tools. Dashboard “Next up” and `/calendar.ics` list jobs only.

The remaining first-run friction is the trigger picker: cron, webhook, queue, and “After another job” sit in the same control.

**Decision:** keep Jobs as the create entry. Do not open the canvas on first create.

## Claim: expand into an advanced multi-step UI

This holds as a UX goal and is missing as a path. There is no “add a step” action on a job. Multi-step work is a separate Workflows nav item. Creating a workflow opens the canvas, even for the default one-step graph (`blankWorkflow` in `apps/web/src/pages/workflows/workflow-values.ts`).

The canvas is the right advanced UI: branches, approval gates, inline steps, and reuse of existing jobs. It is the wrong first screen for “call this URL every five minutes.”

**Decision:** after a job is saved, offer expansion into the existing canvas. One-step jobs keep today’s job show page. The canvas opens after the second step exists. Expansion keeps the job’s trigger, target, policy, and notifications.

Missing expand actions, when that UI work starts:

- From a saved job: add a step, add an approval, run another job after this one.
- From an `after_job` chain: turn this chain into a workflow.

## Claim: every job is a simplified workflow

This holds as a user story. It does not hold as today’s data model.

A job and a one-step workflow overlap on “run this call on a timer.” They diverge everywhere else:

| Surface                            | Job                                                        | Workflow                                                         |
| ---------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------- |
| Start                              | Time, manual, after another job, webhook, SQS, Kafka, NATS | Time schedule or Run now                                         |
| Group, default policy, rate limits | Yes                                                        | No workflow-level fields                                         |
| YAML import and export             | Yes                                                        | None                                                             |
| MCP                                | Create, run, pause, explain, list runs                     | `list_workflows`, `approve_workflow_run`                         |
| Run ops                            | Retries, SLAs, notifications, replay, backfill             | Graph of job runs; replaying a step does not resume the workflow |
| Graph                              | One call, or fan-out inside one run                        | DAG, failure branches, approval gates                            |

**Decision:** keep the public word Job for the one-step case and Workflow for the expanded graph. Store jobs as jobs. Represent expansion by creating a workflow whose first step is that job, or an inline copy of it. Storage unification stays optional, and only after API, YAML, MCP, calendar, and dashboard can treat one record type as a job.

Until those surfaces match, jobs remain the execution unit and workflows remain orchestration.

## Claim: workflows triggered by and triggering other workflows

This is needed for the unified model and is absent today. A workflow starts from a manual run or a time schedule. `after_job` chains jobs to jobs. A workflow node can run a job or an approval. It cannot run another workflow. Sub-workflows are a current non-goal in [design-workflows.md](design-workflows.md).

Two features hide inside “triggered by and/or trigger”:

1. **Chain:** when workflow A finishes, start workflow B. The parent does not wait.
2. **Compose:** a step in A starts workflow B and waits for B to finish, then follows success or failure edges. Approvals inside B pause A. Cancel on A cancels B.

**Decision:** composition is the later feature that matches “expand a job into steps, then reuse that graph.” Build it after workflows can start from events. Until then, a job cannot trigger a workflow, and a workflow cannot trigger another workflow.

Required rules when composition is added:

- Reject cycles across workflows, the same way `validateWorkflowGraph` already rejects cycles inside one graph.
- Snapshot the child graph onto the child run, as workflow runs already snapshot their own graph.
- Start the child exactly once, with a durable idempotency key in the same family as `wf:<workflowRunId>:<node>`.
- Set the parent node outcome from the child workflow run: succeeded, failed, or cancelled.
- Cap nest depth, so a mistaken nest cannot recurse without bound.
- Keep data passing at today’s `{{ parent.* }}` unless a later design adds more. `WorkflowRuntime` currently exposes only the first parent run.

## Friction this direction would remove

People currently have three ways to do more than one call:

- `after_job` on a second job, shown as Chained on the jobs list.
- A fan-out target, which calls several endpoints inside one job run.
- A workflow DAG, with branches and approvals.

[design-workflows.md](design-workflows.md) already says `after_job` is the single-edge case of a workflow. The UI still teaches both. `JobDependencies` does not mention workflows.

Two leaks matter if jobs stay independently scheduled while also sitting in workflows:

- A referenced job keeps its own trigger, so it can fire on its own and again as a workflow step.
- `ChainListener` starts `after_job` children for every finished job run, including a run started by a workflow. A step can therefore launch work outside the graph.

**Decision:** keep fan-out as a job target. It is parallel calls inside one run, with one history row. Prefer graph edges over teaching `after_job` as a separate product, and keep the `after_job` API until existing jobs are migrated or wrapped. When a job is used as a workflow step, stop dual firing unless the user explicitly keeps the job’s own schedule. Workflow step completion should start `after_job` children only when that edge is part of the graph.

## What to preserve

Cloud Trigger is the ops layer for cron and events. The easy job form, retries, overlap, missed-run policy, SLAs, groups, and failed-run replay stay. The canvas is the expansion.

Keep connections, environments, secrets, and groups. They already apply to inline workflow jobs through the job policy resolver.

## Order of later work

1. Create and expand in the UI. Jobs stay the create entry. After save, offer expansion into the existing canvas.
2. One chaining story in the UI. Prefer graph edges. Keep the `after_job` API until migration.
3. Give expanded automations the same start conditions as jobs: webhook, queue, and after another automation.
4. Stop dual firing for jobs used as workflow steps, and stop `after_job` fan-out from workflow step runs unless the graph says so.
5. Add a waiting sub-workflow step, with cycle checks.
6. Consider storage unification only if the public surfaces still need one record type.

## Open choices

These change a later implementation and stay open:

- Whether expansion converts the original job into an inline step, or keeps it as an existing-job node.
- Whether `after_job` remains a supported trigger after the UI stops featuring it.
- Whether a first nested-workflow release is wait-for-completion composition, or fire-and-forget chaining. This record recommends wait-for-completion.

## Risks

- Opening the canvas on first create would make the common cron-and-HTTP path harder.
- Promoting a live job into a workflow changes ids, URLs, badges, YAML, and MCP clients. Expansion needs a compatibility story: keep the job, or keep a stable public id.
- Nested workflows plus approval gates create long-running parents. Timeouts, cancel, and “why didn’t it run?” need to explain the child run.
- Workflows have no group rate limits or workflow-level notifications. A multi-step job still relies on per-step job policy.
- Inline step jobs stay hidden from the default jobs list. Operators still need to open a step’s run.
