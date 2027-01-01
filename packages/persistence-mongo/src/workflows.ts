import {
  type DuplicateWorkflowRunError,
  JobId as JobIdSchema,
  type JobId,
  type NotFoundError,
  type Result,
  type StaleWorkflowRunError,
  type VersionConflictError,
  type Workflow,
  type WorkflowChange,
  type WorkflowFire,
  type WorkflowFireOutcome,
  type WorkflowId,
  WorkflowId as WorkflowIdSchema,
  type WorkflowQuery,
  type WorkflowRepository,
  type WorkflowRun,
  type WorkflowRunId,
  type WorkflowRunQuery,
  type WorkflowRunIndex,
  type WorkflowRunInsertOptions,
  type WorkflowRunRepository,
  type WorkflowScheduleBasis,
  Workflow as WorkflowSchema,
  WorkflowRun as WorkflowRunSchema,
  duplicateWorkflowRun,
  err,
  ok,
  savedWorkflowRun,
  staleWorkflowRun,
  workflowChangeFields,
  workflowRunIndex,
} from '@cloud-trigger/core';
import type { ClientSession, Collection, Db, Filter, MongoClient } from 'mongodb';

import { findNewestFirstPage } from './cursor.js';
import { type Stored, documentParser, toDocument } from './documents.js';
import { casMissed, caseInsensitiveMatch, unlessDuplicateKey } from './errors.js';
import { type FireKeyDocument, insertDurably } from './runs.js';
import { ensureTtlIndex } from './ttl.js';

export type WorkflowDocument = Stored<Workflow> & { startSeq?: number };
export type WorkflowRunDocument = Stored<WorkflowRun> & WorkflowRunIndex;

const fromWorkflowDocument = documentParser(WorkflowSchema);
const fromRunDocument = documentParser(WorkflowRunSchema);

const toRunDocument = (run: WorkflowRun): WorkflowRunDocument => ({
  ...toDocument(run),
  ...workflowRunIndex(run),
});

const scheduleBasisFilter = (
  basedOn: WorkflowScheduleBasis | undefined,
): Filter<WorkflowDocument> =>
  basedOn === undefined
    ? {}
    : {
        nextFireAt: basedOn.nextFireAt,
        fireCount: basedOn.fireCount === 0 ? { $not: { $gt: 0 } } : basedOn.fireCount,
      };

export class MongoWorkflowRepository implements WorkflowRepository {
  static readonly collectionName = 'workflows';

  constructor(
    private readonly client: MongoClient,
    private readonly workflows: Collection<WorkflowDocument>,
    private readonly runs: Collection<WorkflowRunDocument>,
  ) {}

  static async ensureIndexes(workflows: Collection<WorkflowDocument>): Promise<void> {
    await workflows.createIndexes([
      { key: { enabled: 1, nextFireAt: 1 }, name: 'due_workflows' },
      { key: { name: 1 }, name: 'name' },
      {
        key: { environment: 1 },
        name: 'environment',
        partialFilterExpression: { environment: { $type: 'string' } },
      },
      { key: { upstreamJobIds: 1 }, name: 'upstream_jobs' },
      { key: { upstreamWorkflowIds: 1 }, name: 'upstream_workflows' },
      { key: { 'connectionRefs.key': 1 }, name: 'connections' },
      {
        key: { eventSource: 1 },
        name: 'event_source',
        partialFilterExpression: { eventSource: { $type: 'string' } },
      },
      {
        key: { expandedFrom: 1 },
        name: 'expanded_from',
        partialFilterExpression: { expandedFrom: { $type: 'string' } },
      },
    ]);
  }

  async insert(workflow: Workflow): Promise<void> {
    await this.workflows.insertOne(toDocument(workflow));
  }

  async get(id: WorkflowId): Promise<Workflow | undefined> {
    const doc = await this.workflows.findOne({ _id: id });

    return doc ? fromWorkflowDocument(doc) : undefined;
  }

  list(query: WorkflowQuery) {
    const filter: Filter<WorkflowDocument> = query.search
      ? { name: caseInsensitiveMatch(query.search) }
      : {};

    return findNewestFirstPage(this.workflows, filter, query, fromWorkflowDocument);
  }

  async update(
    id: WorkflowId,
    change: WorkflowChange,
    expectedVersion: number,
  ): Promise<Result<Workflow, VersionConflictError | NotFoundError>> {
    const doc = await this.workflows.findOneAndUpdate(
      { _id: id, version: expectedVersion, ...scheduleBasisFilter(change.basedOn) },
      { $set: workflowChangeFields(change, expectedVersion) },
      { returnDocument: 'after' },
    );

    return doc ? ok(fromWorkflowDocument(doc)) : casMissed(this.workflows, 'Workflow', id);
  }

  async delete(id: WorkflowId): Promise<boolean> {
    return (await this.workflows.deleteOne({ _id: id })).deletedCount === 1;
  }

  async findByEnvironment(environment: string): Promise<readonly Workflow[]> {
    const docs = await this.workflows.find({ environment }).sort({ _id: 1 }).toArray();

    return docs.map(fromWorkflowDocument);
  }

  async #findAll(filter: Filter<WorkflowDocument>): Promise<readonly Workflow[]> {
    const docs = await this.workflows.find(filter).sort({ _id: 1 }).toArray();

    return docs.map(fromWorkflowDocument);
  }

  findDependants(upstream: JobId | WorkflowId): Promise<readonly Workflow[]> {
    return this.#findAll({
      $or: [
        { upstreamJobIds: JobIdSchema.parse(upstream) },
        { upstreamWorkflowIds: WorkflowIdSchema.parse(upstream) },
      ],
    });
  }

  findEventSourced(): Promise<readonly Workflow[]> {
    return this.#findAll({ eventSource: { $type: 'string' } });
  }

  findByConnection(key: string, endpoint?: string): Promise<readonly Workflow[]> {
    return this.#findAll({
      connectionRefs: { $elemMatch: { key, ...(endpoint !== undefined && { endpoint }) } },
    });
  }

  async findByExpandedFrom(jobId: JobId): Promise<Workflow | undefined> {
    const [found] = await this.#findAll({ expandedFrom: jobId });

    return found;
  }

  async findDue({ now, limit }: { now: Date; limit: number }): Promise<readonly Workflow[]> {
    const docs = await this.workflows
      .find({ enabled: true, nextFireAt: { $ne: null, $lte: now } })
      .sort({ nextFireAt: 1 })
      .limit(limit)
      .toArray();

    return docs.map(fromWorkflowDocument);
  }

  async fireSchedule(fire: WorkflowFire): Promise<WorkflowFireOutcome> {
    return this.client.withSession((session) =>
      session.withTransaction(async (): Promise<WorkflowFireOutcome> => {
        const advanced = await this.workflows.findOneAndUpdate(
          { _id: fire.id, enabled: true, nextFireAt: fire.from },
          {
            $set: {
              nextFireAt: fire.schedule.nextFireAt,
              lastFiredAt: fire.schedule.lastFiredAt,
              fireCount: fire.schedule.fireCount,
            },
          },
          { session },
        );
        if (advanced === null) {
          await session.abortTransaction();

          return 'refused';
        }
        if (
          advanced.overlap === 'forbid' &&
          (await this.runs.findOne({ workflowId: fire.id, status: 'running' }, { session }))
        ) {
          return 'skipped';
        }
        const doc = toRunDocument(fire.run);
        if (fire.run.idempotencyKey === null) {
          await this.runs.insertOne(doc, { session });

          return 'started';
        }
        const inserted = await this.runs.updateOne(
          { idempotencyKey: fire.run.idempotencyKey },
          { $setOnInsert: doc },
          { upsert: true, session },
        );

        return inserted.upsertedCount === 1 ? 'started' : 'refused';
      }),
    );
  }
}

export class MongoWorkflowRunRepository implements WorkflowRunRepository {
  static readonly collectionName = 'workflow_runs';

  constructor(
    private readonly client: MongoClient,
    private readonly workflows: Collection<WorkflowDocument>,
    private readonly runs: Collection<WorkflowRunDocument>,
    private readonly fireKeys: Collection<FireKeyDocument>,
  ) {}

  static async ensureIndexes(db: Db, retentionDays: number): Promise<void> {
    const runs = db.collection<WorkflowRunDocument>(MongoWorkflowRunRepository.collectionName);
    await ensureTtlIndex(db, MongoWorkflowRunRepository.collectionName, {
      name: 'retention',
      key: { finishedAt: 1 },
      days: retentionDays,
    });
    await runs.createIndexes([
      {
        key: { idempotencyKey: 1 },
        name: 'idempotency',
        unique: true,
        partialFilterExpression: { idempotencyKey: { $type: 'string' } },
      },
      { key: { workflowId: 1, _id: -1 }, name: 'workflow_runs' },
      { key: { status: 1, _id: -1 }, name: 'status' },
      {
        key: { approvalDeadline: 1 },
        name: 'approval_deadline',
        partialFilterExpression: { approvalDeadline: { $type: 'date' } },
      },
      {
        key: { hasQueued: 1 },
        name: 'queued_nodes',
        partialFilterExpression: { hasQueued: true },
      },
      {
        key: { 'parentNode.runId': 1 },
        name: 'running_children',
        partialFilterExpression: { status: 'running', 'parentNode.runId': { $type: 'string' } },
      },
      {
        key: { handoffPending: 1 },
        name: 'handoff_pending',
        partialFilterExpression: { handoffPending: true },
      },
    ]);
  }

  async insert(
    run: WorkflowRun,
    opts: WorkflowRunInsertOptions = {},
  ): Promise<Result<WorkflowRun, DuplicateWorkflowRunError>> {
    const durableKey = opts.durableKey === true ? run.idempotencyKey : null;
    const serialized = opts.serialized === true;
    const insert = async (session: ClientSession): Promise<void> => {
      if (serialized) {
        await this.workflows.updateOne(
          { _id: run.workflowId },
          { $inc: { startSeq: 1 } },
          { session },
        );
      }
      await this.runs.insertOne(toRunDocument(run), { session });
    };
    const inserted = await unlessDuplicateKey<unknown, DuplicateWorkflowRunError>(
      () =>
        durableKey !== null
          ? insertDurably(
              this.client,
              this.fireKeys,
              { _id: durableKey, jobId: run.workflowId, createdAt: run.createdAt },
              insert,
            )
          : serialized
            ? this.client.withSession((session) => session.withTransaction(() => insert(session)))
            : this.runs.insertOne(toRunDocument(run)),
      () => duplicateWorkflowRun(run),
    );

    return inserted.map(() => run);
  }

  async get(id: WorkflowRunId): Promise<WorkflowRun | undefined> {
    const doc = await this.runs.findOne({ _id: id });

    return doc ? fromRunDocument(doc) : undefined;
  }

  list(query: WorkflowRunQuery) {
    const filter: Filter<WorkflowRunDocument> = {
      ...(query.workflowId !== undefined && { workflowId: query.workflowId }),
      ...(query.status !== undefined &&
        query.status.length > 0 && { status: { $in: [...query.status] } }),
    };

    return findNewestFirstPage(this.runs, filter, query, fromRunDocument);
  }

  async update(
    next: WorkflowRun,
    expectedVersion: number,
  ): Promise<Result<WorkflowRun, StaleWorkflowRunError>> {
    const saved = savedWorkflowRun(next, expectedVersion);
    const result = await this.runs.replaceOne(
      { _id: next.id, version: expectedVersion },
      toRunDocument(saved),
    );

    return result.modifiedCount === 1 ? ok(saved) : err(staleWorkflowRun(next.id));
  }

  async findExpiredApprovals({
    now,
    limit,
  }: {
    now: Date;
    limit: number;
  }): Promise<readonly WorkflowRun[]> {
    const docs = await this.runs
      .find({ approvalDeadline: { $ne: null, $lte: now } })
      .sort({ approvalDeadline: 1 })
      .limit(limit)
      .toArray();

    return docs.map(fromRunDocument);
  }

  async findHandoffPending({ limit }: { limit: number }): Promise<readonly WorkflowRun[]> {
    const docs = await this.runs
      .find({ handoffPending: true })
      .sort({ _id: 1 })
      .limit(limit)
      .toArray();

    return docs.map(fromRunDocument);
  }

  async findRunningChildren({
    limit,
    after,
  }: {
    limit: number;
    after?: WorkflowRunId | undefined;
  }): Promise<readonly WorkflowRun[]> {
    const docs = await this.runs
      .find({
        status: 'running',
        'parentNode.runId': { $type: 'string' },
        ...(after !== undefined && { _id: { $gt: after } }),
      })
      .sort({ _id: 1 })
      .limit(limit)
      .toArray();

    return docs.map(fromRunDocument);
  }

  async findWithQueuedNodes({
    limit,
    after,
  }: {
    limit: number;
    after?: WorkflowRunId | undefined;
  }): Promise<readonly WorkflowRun[]> {
    const docs = await this.runs
      .find({ hasQueued: true, ...(after !== undefined && { _id: { $gt: after } }) })
      .sort({ _id: 1 })
      .limit(limit)
      .toArray();

    return docs.map(fromRunDocument);
  }
}
