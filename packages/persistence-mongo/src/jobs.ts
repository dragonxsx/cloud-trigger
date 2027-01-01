import {
  AUTO_PAUSE_REASON,
  autoPauseReason,
  type Job,
  JobId as JobIdSchema,
  type JobId,
  type JobQuery,
  type JobRepository,
  type JobSortField,
  type JobStateFilter,
  type JobUpdate,
  type NotFoundError,
  type PendingRun,
  type Result,
  type ScheduleState,
  type ScheduleStore,
  type StaleClaimError,
  type VersionConflictError,
  WorkflowId as WorkflowIdSchema,
  type WorkflowId,
  err,
  ok,
  staleClaim,
  userEditableJobFields,
} from '@cloud-trigger/core';
import {
  type ClientSession,
  type Collection,
  type Document,
  type Filter,
  type MongoClient,
} from 'mongodb';

import { findNewestFirstPage, findSortedPage } from './cursor.js';
import {
  type JobDocument,
  type RunDocument,
  fromJobDocument,
  toJobDocument,
  toRunDocument,
} from './documents.js';
import { casMissed, caseInsensitiveMatch } from './errors.js';

const SORT_KEYS: Record<JobSortField, Document | string> = {
  name: { $toLower: '$name' },
  nextRun: {
    $cond: [
      { $and: ['$enabled', { $eq: [{ $ifNull: ['$pausedReason', null] }, null] }] },
      '$schedule.nextFireAt',
      null,
    ],
  },
  lastSuccess: '$schedule.lastSuccessAt',
  failures: '$schedule.consecutiveFailures',
};

const STATE_FILTERS: Record<JobStateFilter, Filter<JobDocument>> = {
  active: { enabled: true, pausedReason: null },
  paused: { enabled: true, pausedReason: { $ne: null } },
  disabled: { enabled: false },
};

export class MongoJobRepository implements JobRepository {
  constructor(private readonly jobs: Collection<JobDocument>) {}

  async insert(job: Job): Promise<void> {
    await this.jobs.insertOne(toJobDocument(job));
  }

  async get(id: JobId): Promise<Job | undefined> {
    const doc = await this.jobs.findOne({ _id: id });

    return doc ? fromJobDocument(doc) : undefined;
  }

  async list(query: JobQuery) {
    const filter: Filter<JobDocument> = {};
    if (query.search) {
      filter.name = caseInsensitiveMatch(query.search);
    }
    if (query.tag) {
      filter.tags = query.tag;
    }
    if (query.groupId) {
      filter.groupId = query.groupId;
    }
    if (query.environment) {
      filter.environment = query.environment;
    }
    if (query.enabled !== undefined) {
      filter.enabled = query.enabled;
    }
    if (query.slaBreached !== undefined) {
      filter.slaBreachedAt = query.slaBreached ? { $ne: null } : null;
    }
    if (query.state !== undefined) {
      filter.$and = [STATE_FILTERS[query.state]];
    }
    if (query.failing !== undefined) {
      filter['schedule.consecutiveFailures'] = query.failing ? { $gt: 0 } : 0;
    }
    if (query.inWorkflow !== undefined) {
      filter.workflowId = query.inWorkflow ? { $ne: null } : null;
    }

    return query.sort
      ? findSortedPage(
          this.jobs,
          filter,
          query,
          { key: SORT_KEYS[query.sort.field], order: query.sort.order },
          fromJobDocument,
        )
      : findNewestFirstPage(this.jobs, filter, query, fromJobDocument);
  }

  async update(
    id: JobId,
    update: JobUpdate,
    expectedVersion: number,
  ): Promise<Result<Job, VersionConflictError | NotFoundError>> {
    const { reschedule } = update;
    const doc = await this.jobs.findOneAndUpdate(
      {
        _id: id,
        version: expectedVersion,
        ...(reschedule && {
          'schedule.nextFireAt': reschedule.basedOn.nextFireAt,
          'schedule.fireCount': reschedule.basedOn.fireCount,
        }),
      },
      {
        $set: {
          ...userEditableJobFields(update.spec),
          updatedAt: update.updatedAt,
          version: expectedVersion + 1,
          schedulerLease: null,
          ...(reschedule && { 'schedule.nextFireAt': reschedule.nextFireAt }),
          ...(update.upstreamJobIds && { upstreamJobIds: [...update.upstreamJobIds] }),
          ...(update.upstreamWorkflowIds && {
            upstreamWorkflowIds: [...update.upstreamWorkflowIds],
          }),
          ...(update.connectionRefs && { connectionRefs: [...update.connectionRefs] }),
          ...(update.eventSource !== undefined && { eventSource: update.eventSource }),
          ...(update.heldBy && { heldBy: [...update.heldBy] }),
          ...(update.ownership && {
            workflowId: update.ownership.workflowId,
            pausedReason: update.ownership.pausedReason,
            slaBreachedAt: update.ownership.slaBreachedAt,
            'schedule.successDeadline': update.ownership.successDeadline,
          }),
        },
      },
      { returnDocument: 'after' },
    );

    return doc ? ok(fromJobDocument(doc)) : casMissed(this.jobs, 'Job', id);
  }

  async delete(id: JobId): Promise<boolean> {
    const res = await this.jobs.deleteOne({ _id: id });

    return res.deletedCount === 1;
  }

  async patchSchedule(
    id: JobId,
    patch: Partial<ScheduleState>,
    extra: { pausedReason?: string | null; slaBreachedAt?: Date | null } = {},
  ): Promise<void> {
    const set: Record<string, unknown> = Object.fromEntries(
      Object.entries(patch).map(([key, value]) => [`schedule.${key}`, value]),
    );
    if (extra.pausedReason !== undefined) {
      set['pausedReason'] = extra.pausedReason;
    }
    if (extra.slaBreachedAt !== undefined) {
      set['slaBreachedAt'] = extra.slaBreachedAt;
    }
    if (Object.keys(set).length > 0) {
      await this.jobs.updateOne({ _id: id }, { $set: set });
    }
  }

  async findDependants(upstream: JobId | WorkflowId): Promise<readonly Job[]> {
    const docs = await this.jobs
      .find({
        $or: [
          { upstreamJobIds: JobIdSchema.parse(upstream) },
          { upstreamWorkflowIds: WorkflowIdSchema.parse(upstream) },
        ],
      })
      .sort({ _id: 1 })
      .toArray();

    return docs.map(fromJobDocument);
  }

  async findByEnvironment(environment: string): Promise<readonly Job[]> {
    const docs = await this.jobs.find({ environment }).sort({ _id: 1 }).toArray();

    return docs.map(fromJobDocument);
  }

  async findByConnection(key: string, endpoint?: string): Promise<readonly Job[]> {
    const docs = await this.jobs
      .find({
        connectionRefs: { $elemMatch: { key, ...(endpoint !== undefined && { endpoint }) } },
      })
      .sort({ _id: 1 })
      .toArray();

    return docs.map(fromJobDocument);
  }

  async findEventSourced(): Promise<readonly Job[]> {
    const docs = await this.jobs
      .find({ eventSource: { $type: 'string' } })
      .sort({ _id: 1 })
      .toArray();

    return docs.map(fromJobDocument);
  }

  async findHeld(): Promise<readonly Job[]> {
    const docs = await this.jobs
      .find({ heldBy: { $type: 'string' } })
      .sort({ _id: 1 })
      .toArray();

    return docs.map(fromJobDocument);
  }

  async findByName(name: string): Promise<readonly Job[]> {
    const docs = await this.jobs.find({ name }).sort({ _id: 1 }).toArray();

    return docs.map(fromJobDocument);
  }

  tags(): Promise<readonly string[]> {
    return this.jobs.distinct('tags', { tags: { $type: 'string' } });
  }

  async findStaleJobs(p: { now: Date; limit: number }): Promise<readonly Job[]> {
    const docs = await this.jobs
      .find({ enabled: true, slaBreachedAt: null, 'schedule.successDeadline': { $lte: p.now } })
      .sort({ 'schedule.successDeadline': 1 })
      .limit(p.limit)
      .toArray();

    return docs.map(fromJobDocument);
  }

  async updateSlaState(
    job: Job,
    update: { slaBreachedAt: Date | null; successDeadline: Date | null },
  ): Promise<boolean> {
    const res = await this.jobs.updateOne(
      {
        _id: job.id,
        slaBreachedAt: job.slaBreachedAt,
        'schedule.successDeadline': job.schedule.successDeadline,
      },
      {
        $set: {
          slaBreachedAt: update.slaBreachedAt,
          'schedule.successDeadline': update.successDeadline,
        },
      },
    );

    return res.matchedCount === 1;
  }

  async recordFailure(id: JobId, p: { pauseAfter?: number | undefined }): Promise<string | null> {
    const failures = '$schedule.consecutiveFailures';
    const pipeline: Document[] = [
      { $set: { 'schedule.consecutiveFailures': { $add: [failures, 1] } } },
    ];
    if (p.pauseAfter !== undefined) {
      pipeline.push({
        $set: {
          pausedReason: {
            $cond: [
              { $and: [{ $eq: ['$pausedReason', null] }, { $gte: [failures, p.pauseAfter] }] },
              {
                $concat: [
                  AUTO_PAUSE_REASON.prefix,
                  { $toString: failures },
                  AUTO_PAUSE_REASON.suffix,
                ],
              },
              '$pausedReason',
            ],
          },
        },
      });
    }
    const before = await this.jobs.findOneAndUpdate({ _id: id }, pipeline, {
      returnDocument: 'before',
      projection: { pausedReason: 1, 'schedule.consecutiveFailures': 1 },
    });

    return before
      ? autoPauseReason(
          {
            pausedReason: before.pausedReason,
            consecutiveFailures: before.schedule.consecutiveFailures,
          },
          p.pauseAfter,
        )
      : null;
  }
}

export class MongoScheduleStore implements ScheduleStore {
  constructor(
    private readonly client: MongoClient,
    private readonly jobs: Collection<JobDocument>,
    private readonly runs: Collection<RunDocument>,
  ) {}

  async claimDue(p: {
    now: Date;
    ownerId: string;
    leaseMs: number;
    limit: number;
  }): Promise<readonly Job[]> {
    const claimed: Job[] = [];
    for (let i = 0; i < p.limit; i++) {
      const doc = await this.jobs.findOneAndUpdate(
        {
          enabled: true,
          pausedReason: null,
          'heldBy.0': { $exists: false },
          'schedule.nextFireAt': { $lte: p.now },
          $or: [{ schedulerLease: null }, { 'schedulerLease.until': { $lt: p.now } }],
        },
        {
          $set: {
            schedulerLease: { owner: p.ownerId, until: new Date(p.now.getTime() + p.leaseMs) },
          },
        },
        { sort: { 'schedule.nextFireAt': 1 }, returnDocument: 'after' },
      );
      if (!doc) {
        break;
      }
      claimed.push(fromJobDocument(doc));
    }

    return claimed;
  }

  async commitFire(p: {
    jobId: JobId;
    jobVersion: number;
    ownerId: string;
    now: Date;
    runs: readonly PendingRun[];
    schedule: Pick<ScheduleState, 'nextFireAt' | 'lastFiredAt' | 'fireCount'>;
  }): Promise<Result<readonly PendingRun[], StaleClaimError>> {
    return this.client.withSession((session) =>
      session.withTransaction(async () => {
        const claimed = await this.jobs.updateOne(
          {
            _id: p.jobId,
            version: p.jobVersion,
            'schedulerLease.owner': p.ownerId,
            'schedulerLease.until': { $gt: p.now },
          },
          {
            $set: {
              'schedule.nextFireAt': p.schedule.nextFireAt,
              'schedule.lastFiredAt': p.schedule.lastFiredAt,
              'schedule.fireCount': p.schedule.fireCount,
              schedulerLease: null,
            },
          },
          { session },
        );
        if (claimed.matchedCount === 0) {
          await session.abortTransaction();

          return err(staleClaim(p.jobId));
        }
        const inserted: PendingRun[] = [];
        for (const run of p.runs) {
          if (await this.#upsertUnlessKeyTaken(run, session)) {
            inserted.push(run);
          }
        }

        return ok(inserted);
      }),
    );
  }

  async #upsertUnlessKeyTaken(run: PendingRun, session: ClientSession): Promise<boolean> {
    const doc = toRunDocument(run);
    if (run.idempotencyKey === null) {
      await this.runs.insertOne(doc, { session });

      return true;
    }
    const res = await this.runs.updateOne(
      { idempotencyKey: run.idempotencyKey },
      { $setOnInsert: doc },
      { upsert: true, session },
    );

    return res.upsertedCount === 1;
  }
}
