import {
  type DuplicateWorkflowRunError,
  type JobId,
  type NotFoundError,
  type Result,
  type StaleWorkflowRunError,
  type VersionConflictError,
  Workflow,
  type WorkflowChange,
  type WorkflowFire,
  type WorkflowFireOutcome,
  type WorkflowId,
  type WorkflowQuery,
  type WorkflowRepository,
  WorkflowRun,
  type WorkflowRunId,
  type WorkflowRunInsertOptions,
  type WorkflowRunQuery,
  type WorkflowRunRepository,
  duplicateWorkflowRun,
  err,
  notFound,
  ok,
  savedWorkflowRun,
  scheduleMovedSince,
  staleWorkflowRun,
  versionConflict,
  workflowChangeFields,
  workflowRunIndex,
} from '@cloud-trigger/core';
import { type SQL, sql } from 'drizzle-orm';

import { docParser } from './codec.js';
import { and, containsInsensitive, inList, newestFirstPage } from './query.js';
import { type RowValues, assignments, insertInto } from './rows.js';
import { insertDurably } from './runs.js';
import type { SqlSession } from './session.js';

const workflowFromRow = docParser(Workflow);
const runFromRow = docParser(WorkflowRun);

const workflowColumns = (workflow: Workflow): RowValues<'workflows'> => ({
  id: workflow.id,
  name: workflow.name,
  enabled: workflow.enabled,
  environment: workflow.environment,
  event_source: workflow.eventSource,
  expanded_from: workflow.expandedFrom,
  next_fire_at: workflow.nextFireAt,
  version: workflow.version,
  created_at: workflow.createdAt,
  doc: workflow,
});

const runColumns = (run: WorkflowRun): RowValues<'workflow_runs'> => {
  const index = workflowRunIndex(run);

  return {
    id: run.id,
    workflow_id: run.workflowId,
    status: run.status,
    idempotency_key: run.idempotencyKey,
    has_queued: index.hasQueued,
    approval_deadline: index.approvalDeadline,
    handoff_pending: run.handoffPending ? true : null,
    parent_run_id: run.parentNode?.runId ?? null,
    finished_at: run.finishedAt,
    version: run.version,
    doc: run,
  };
};

export class SqlWorkflowRepository implements WorkflowRepository {
  constructor(private readonly session: SqlSession) {}

  async insert(workflow: Workflow): Promise<void> {
    await this.session.transaction(async () => {
      await this.session.run(insertInto(this.session, 'workflows', workflowColumns(workflow)));
      await this.#writeEdges(workflow);
    });
  }

  async #deleteEdges(id: WorkflowId): Promise<void> {
    await this.session.run(sql`DELETE FROM workflow_upstreams WHERE workflow_id = ${id}`);
    await this.session.run(sql`DELETE FROM workflow_connections WHERE workflow_id = ${id}`);
  }

  async #writeEdges(workflow: Workflow): Promise<void> {
    await this.#deleteEdges(workflow.id);
    for (const upstream of new Set([...workflow.upstreamJobIds, ...workflow.upstreamWorkflowIds])) {
      await this.session.run(
        insertInto(this.session, 'workflow_upstreams', {
          workflow_id: workflow.id,
          upstream_id: upstream,
        }),
      );
    }
    for (const ref of workflow.connectionRefs) {
      await this.session.run(
        sql`${insertInto(this.session, 'workflow_connections', {
          workflow_id: workflow.id,
          connection_key: ref.key,
          endpoint_key: ref.endpoint ?? '',
        })} ON CONFLICT DO NOTHING`,
      );
    }
  }

  async get(id: WorkflowId): Promise<Workflow | undefined> {
    const [row] = await this.session.all(sql`SELECT doc FROM workflows WHERE id = ${id}`);

    return row ? workflowFromRow(row) : undefined;
  }

  list(query: WorkflowQuery) {
    const where = and([containsInsensitive(this.session.dialect, 'name', query.search)]);

    return newestFirstPage(this.session, sql`workflows`, where, query, workflowFromRow);
  }

  async update(
    id: WorkflowId,
    change: WorkflowChange,
    expectedVersion: number,
  ): Promise<Result<Workflow, VersionConflictError | NotFoundError>> {
    return this.session.transaction(
      async (): Promise<Result<Workflow, VersionConflictError | NotFoundError>> => {
        const [row] = await this.session.all(
          sql`SELECT doc FROM workflows WHERE id = ${id} ${this.session.dialect.forUpdate}`,
        );
        if (!row) {
          return err(notFound('Workflow', id));
        }
        const current = workflowFromRow(row);
        if (current.version !== expectedVersion || scheduleMovedSince(current, change.basedOn)) {
          return err(versionConflict('Workflow', id));
        }
        const next = Workflow.parse({
          ...current,
          ...workflowChangeFields(change, expectedVersion),
        });
        const { id: _id, created_at: _createdAt, ...changes } = workflowColumns(next);
        await this.session.run(sql`
          UPDATE workflows SET ${assignments(this.session, 'workflows', changes)}
          WHERE id = ${id}`);
        await this.#writeEdges(next);

        return ok(next);
      },
    );
  }

  async delete(id: WorkflowId): Promise<boolean> {
    return this.session.transaction(async () => {
      await this.#deleteEdges(id);

      return (await this.session.run(sql`DELETE FROM workflows WHERE id = ${id}`)) === 1;
    });
  }

  async findByEnvironment(environment: string): Promise<readonly Workflow[]> {
    const rows = await this.session.all(
      sql`SELECT doc FROM workflows WHERE environment = ${environment} ORDER BY id`,
    );

    return rows.map(workflowFromRow);
  }

  async #findAll(where: SQL): Promise<readonly Workflow[]> {
    const rows = await this.session.all(sql`SELECT doc FROM workflows WHERE ${where} ORDER BY id`);

    return rows.map(workflowFromRow);
  }

  findDependants(upstream: JobId | WorkflowId): Promise<readonly Workflow[]> {
    return this.#findAll(sql`EXISTS (
      SELECT 1 FROM workflow_upstreams u
      WHERE u.workflow_id = workflows.id AND u.upstream_id = ${upstream})`);
  }

  findEventSourced(): Promise<readonly Workflow[]> {
    return this.#findAll(sql`event_source IS NOT NULL`);
  }

  findByConnection(key: string, endpoint?: string): Promise<readonly Workflow[]> {
    return this.#findAll(sql`EXISTS (
      SELECT 1 FROM workflow_connections c
      WHERE c.workflow_id = workflows.id AND c.connection_key = ${key}
      ${endpoint === undefined ? sql`` : sql`AND c.endpoint_key = ${endpoint}`})`);
  }

  async findByExpandedFrom(jobId: JobId): Promise<Workflow | undefined> {
    const [found] = await this.#findAll(sql`expanded_from = ${jobId}`);

    return found;
  }

  async findDue({ now, limit }: { now: Date; limit: number }): Promise<readonly Workflow[]> {
    const rows = await this.session.all(sql`
      SELECT doc FROM workflows WHERE enabled = 1 AND next_fire_at <= ${now.getTime()}
      ORDER BY next_fire_at LIMIT ${limit}`);

    return rows.map(workflowFromRow);
  }

  async fireSchedule(fire: WorkflowFire): Promise<WorkflowFireOutcome> {
    return this.session.transaction(async (): Promise<WorkflowFireOutcome> => {
      const [row] = await this.session.all(sql`
        SELECT doc FROM workflows
        WHERE id = ${fire.id} AND enabled = 1 AND next_fire_at = ${fire.from.getTime()}
        ${this.session.dialect.forUpdate}`);
      if (!row) {
        return 'refused';
      }
      const current = workflowFromRow(row);
      const skipped = current.overlap === 'forbid' && (await this.#hasRunningRun(fire.id));
      const inserted = skipped
        ? 0
        : await this.session.run(
            sql`${insertInto(this.session, 'workflow_runs', runColumns(fire.run))} ON CONFLICT DO NOTHING`,
          );
      const next = Workflow.parse({ ...current, ...fire.schedule });
      await this.session.run(sql`
        UPDATE workflows SET ${assignments(this.session, 'workflows', {
          next_fire_at: next.nextFireAt,
          doc: next,
        })}
        WHERE id = ${fire.id}`);

      if (skipped) {
        return 'skipped';
      }

      return inserted === 1 ? 'started' : 'refused';
    });
  }

  async #hasRunningRun(id: WorkflowId): Promise<boolean> {
    const rows = await this.session.all(
      sql`SELECT id FROM workflow_runs WHERE workflow_id = ${id} AND status = 'running' LIMIT 1`,
    );

    return rows.length > 0;
  }
}

export class SqlWorkflowRunRepository implements WorkflowRunRepository {
  #legacyBackfillDrained = false;

  constructor(private readonly session: SqlSession) {}

  async insert(
    run: WorkflowRun,
    opts: WorkflowRunInsertOptions = {},
  ): Promise<Result<WorkflowRun, DuplicateWorkflowRunError>> {
    const durableKey = opts.durableKey === true ? run.idempotencyKey : null;
    const insertRow = async () =>
      (await this.session.run(
        sql`${insertInto(this.session, 'workflow_runs', runColumns(run))} ON CONFLICT DO NOTHING`,
      )) === 1;
    const insert = () =>
      opts.serialized === true
        ? this.session.transaction(async () => {
            await this.session.all(
              sql`SELECT id FROM workflows WHERE id = ${run.workflowId} ${this.session.dialect.forUpdate}`,
            );

            return insertRow();
          })
        : insertRow();
    const inserted =
      durableKey === null
        ? await insert()
        : await insertDurably(
            this.session,
            { key: durableKey, ownerId: run.workflowId, createdAt: run.createdAt },
            insert,
          );

    return inserted ? ok(run) : err(duplicateWorkflowRun(run));
  }

  async get(id: WorkflowRunId): Promise<WorkflowRun | undefined> {
    const [row] = await this.session.all(sql`SELECT doc FROM workflow_runs WHERE id = ${id}`);

    return row ? runFromRow(row) : undefined;
  }

  list(query: WorkflowRunQuery) {
    const where = and([
      query.workflowId ? sql`workflow_id = ${query.workflowId}` : undefined,
      query.status?.length ? sql`status IN (${inList(query.status)})` : undefined,
    ]);

    return newestFirstPage(this.session, sql`workflow_runs`, where, query, runFromRow);
  }

  async update(
    next: WorkflowRun,
    expectedVersion: number,
  ): Promise<Result<WorkflowRun, StaleWorkflowRunError>> {
    const saved = savedWorkflowRun(next, expectedVersion);
    const {
      id: _id,
      workflow_id: _workflowId,
      idempotency_key: _key,
      ...changes
    } = runColumns(saved);
    const changed = await this.session.run(sql`
      UPDATE workflow_runs SET ${assignments(this.session, 'workflow_runs', changes)}
      WHERE id = ${next.id} AND version = ${expectedVersion}`);

    return changed === 1 ? ok(saved) : err(staleWorkflowRun(next.id));
  }

  async expireFinished(before: Date, backfillLimit: number): Promise<void> {
    await this.session.run(
      sql`DELETE FROM workflow_runs WHERE finished_at IS NOT NULL AND finished_at < ${before.getTime()}`,
    );
    if (this.#legacyBackfillDrained) {
      return;
    }
    const legacy = await this.session.all(sql`
      SELECT doc FROM workflow_runs WHERE finished_at IS NULL AND status <> 'running'
      LIMIT ${backfillLimit}`);
    this.#legacyBackfillDrained = legacy.length < backfillLimit;
    await this.session.transaction(async () => {
      for (const run of legacy.map(runFromRow)) {
        await this.session.run(sql`
          UPDATE workflow_runs SET ${assignments(this.session, 'workflow_runs', {
            finished_at: run.finishedAt ?? run.updatedAt,
          })}
          WHERE id = ${run.id}`);
      }
    });
  }

  async findExpiredApprovals({
    now,
    limit,
  }: {
    now: Date;
    limit: number;
  }): Promise<readonly WorkflowRun[]> {
    const rows = await this.session.all(sql`
      SELECT doc FROM workflow_runs WHERE approval_deadline <= ${now.getTime()}
      ORDER BY approval_deadline LIMIT ${limit}`);

    return rows.map(runFromRow);
  }

  async findHandoffPending({ limit }: { limit: number }): Promise<readonly WorkflowRun[]> {
    const rows = await this.session.all(
      sql`SELECT doc FROM workflow_runs WHERE handoff_pending IS NOT NULL ORDER BY id LIMIT ${limit}`,
    );

    return rows.map(runFromRow);
  }

  async findRunningChildren({
    limit,
    after,
  }: {
    limit: number;
    after?: WorkflowRunId | undefined;
  }): Promise<readonly WorkflowRun[]> {
    const where = and([
      sql`parent_run_id IS NOT NULL AND status = 'running'`,
      after === undefined ? undefined : sql`id > ${after}`,
    ]);
    const rows = await this.session.all(
      sql`SELECT doc FROM workflow_runs WHERE ${where} ORDER BY id LIMIT ${limit}`,
    );

    return rows.map(runFromRow);
  }

  async findWithQueuedNodes({
    limit,
    after,
  }: {
    limit: number;
    after?: WorkflowRunId | undefined;
  }): Promise<readonly WorkflowRun[]> {
    const where = and([sql`has_queued = 1`, after === undefined ? undefined : sql`id > ${after}`]);
    const rows = await this.session.all(
      sql`SELECT doc FROM workflow_runs WHERE ${where} ORDER BY id LIMIT ${limit}`,
    );

    return rows.map(runFromRow);
  }
}
