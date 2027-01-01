import {
  type DomainError,
  FAILURE_LIKE_STATUSES,
  JobId,
  MAX_FAILURE_CODE_LENGTH,
  type Page,
  type PendingRun,
  type Run,
  type RunFailureGroup,
  type RunFailureGroupQuery,
  type RunId,
  type RunQuery,
  type RunQueue,
  type RunRepository,
  type RunStatus,
  type RunningRun,
  type SlaUpdate,
  type Result,
  type StaleRunError,
  UNKNOWN_FAILURE,
  bufferFull,
  duplicateRun,
  err,
  failureGroup,
  ok,
  overlapSlotKey,
  pruneGroups,
  staleRun,
} from '@cloud-trigger/core';
import type { ClientSession, Collection, Document, Filter, MongoClient } from 'mongodb';
import { z } from 'zod';

import { findNewestFirstPage } from './cursor.js';
import {
  type RunDocument,
  fromRunDocument,
  fromRunningDocument,
  toRunDocument,
} from './documents.js';
import { unlessDuplicateKey } from './errors.js';

const replaceKeepingLateness = (next: Run): Document[] => {
  const doc = toRunDocument(next);

  return [
    {
      $replaceWith: {
        $mergeObjects: [
          { $literal: doc },
          {
            late: { $or: [{ $eq: ['$late', true] }, doc.late] },
            lateReasons: {
              $cond: [{ $eq: ['$late', true] }, '$lateReasons', { $literal: doc.lateReasons }],
            },
            slaDeadline: { $cond: [{ $eq: ['$late', true] }, null, { $literal: doc.slaDeadline }] },
          },
        ],
      },
    },
  ];
};

const casFilter = (previous: Run): Filter<RunDocument> =>
  previous.status === 'running'
    ? {
        _id: previous.id,
        status: 'running',
        updatedAt: previous.updatedAt,
        'lease.workerId': previous.lease.workerId,
        'lease.until': previous.lease.until,
      }
    : { _id: previous.id, status: previous.status, updatedAt: previous.updatedAt };

const isFailure = { $in: [...FAILURE_LIKE_STATUSES] };

const OPEN_FAILURE_GROUPS: Document[] = [
  { $match: { status: isFailure, acknowledgedAt: null } },
  {
    $group: {
      _id: { jobId: '$jobId', failureKey: { $ifNull: ['$failureKey', UNKNOWN_FAILURE] } },
      count: { $sum: 1 },
      latestId: { $max: '$_id' },
    },
  },
];

const FailureGroupRow = z.object({
  _id: z.object({ jobId: JobId, failureKey: z.string() }),
  count: z.number(),
  latest: z.looseObject({ _id: z.string() }),
});
const GroupTotal = z.object({ total: z.number() });

const ERROR_CODE = { $ifNull: ['$result.error.code', ''] };

export async function backfillFailureKeys(runs: Collection<RunDocument>): Promise<void> {
  await runs.updateMany({ status: isFailure, failureKey: null }, [
    {
      $set: {
        failureKey: {
          $cond: [
            { $eq: [ERROR_CODE, ''] },
            UNKNOWN_FAILURE,
            {
              $concat: [
                { $substrCP: [ERROR_CODE, 0, MAX_FAILURE_CODE_LENGTH] },
                {
                  $ifNull: [{ $concat: [':', { $toString: '$result.statusCode' }] }, ''],
                },
              ],
            },
          ],
        },
      },
    },
  ]);
}

export interface FireKeyDocument {
  _id: string;
  jobId: string;
  createdAt: Date;
}

export const insertDurably = (
  client: MongoClient,
  fireKeys: Collection<FireKeyDocument>,
  fireKey: FireKeyDocument,
  insert: (session: ClientSession) => Promise<unknown>,
): Promise<unknown> =>
  client.withSession((session) =>
    session.withTransaction(async () => {
      await fireKeys.insertOne(fireKey, { session });
      await insert(session);
    }),
  );

export class MongoRunRepository implements RunRepository {
  static readonly fireKeysCollectionName = 'fire_keys';

  constructor(
    private readonly client: MongoClient,
    private readonly runs: Collection<RunDocument>,
    private readonly fireKeys: Collection<FireKeyDocument>,
  ) {}

  async insert(
    run: PendingRun,
    opts: { durableKey?: boolean } = {},
  ): Promise<Result<PendingRun, DomainError<'duplicate_run'>>> {
    const durableKey = opts.durableKey === true ? run.idempotencyKey : null;
    const inserted = await unlessDuplicateKey(
      () =>
        durableKey === null
          ? this.runs.insertOne(toRunDocument(run))
          : insertDurably(
              this.client,
              this.fireKeys,
              { _id: durableKey, jobId: run.jobId, createdAt: run.createdAt },
              (session) => this.runs.insertOne(toRunDocument(run), { session }),
            ),
      () => duplicateRun(run),
    );

    return inserted.map(() => run);
  }

  async get(id: RunId): Promise<Run | undefined> {
    const doc = await this.runs.findOne({ _id: id });

    return doc ? fromRunDocument(doc) : undefined;
  }

  async list(query: RunQuery) {
    const filter: Filter<RunDocument> = {};
    if (query.jobId) {
      filter.jobId = query.jobId;
    }
    if (query.status?.length) {
      filter.status = { $in: [...query.status] };
    }
    if (query.reason) {
      filter.reason = query.reason;
    }
    if (query.late !== undefined) {
      filter.late = query.late;
    }
    if (query.acknowledged !== undefined) {
      filter.acknowledgedAt = query.acknowledged ? { $ne: null } : null;
    }
    if (query.from || query.to) {
      filter.scheduledAt = {
        ...(query.from && { $gte: query.from }),
        ...(query.to && { $lt: query.to }),
      };
    }

    if (query.finishedFrom || query.finishedTo) {
      filter['finishedAt'] = {
        ...(query.finishedFrom && { $gte: query.finishedFrom }),
        ...(query.finishedTo && { $lt: query.finishedTo }),
      };
    }
    if (query.failureKey !== undefined) {
      filter.failureKey =
        query.failureKey === UNKNOWN_FAILURE ? { $in: [UNKNOWN_FAILURE, null] } : query.failureKey;
      filter.$and = [{ status: isFailure }];
    }
    if (query.errorCode !== undefined) {
      filter['result.error.code'] = query.errorCode;
    }

    return findNewestFirstPage(this.runs, filter, query, fromRunDocument);
  }

  async failureGroups(query: RunFailureGroupQuery): Promise<Page<RunFailureGroup>> {
    const [rows, [counted]] = await Promise.all([
      this.runs
        .aggregate([
          ...OPEN_FAILURE_GROUPS,
          { $sort: { latestId: -1 } },
          { $skip: query.offset ?? 0 },
          { $limit: query.limit },
          {
            $lookup: {
              from: this.runs.collectionName,
              localField: 'latestId',
              foreignField: '_id',
              as: 'latest',
            },
          },
          { $unwind: '$latest' },
        ])
        .toArray(),
      this.runs.aggregate([...OPEN_FAILURE_GROUPS, { $count: 'total' }]).toArray(),
    ]);

    return {
      items: rows.map((raw) => {
        const row = FailureGroupRow.parse(raw);

        return failureGroup({
          failureKey: row._id.failureKey,
          count: row.count,
          latest: fromRunDocument(row.latest),
        });
      }),
      nextCursor: null,
      total: counted === undefined ? 0 : GroupTotal.parse(counted).total,
    };
  }

  async transition(previous: Run, next: Run): Promise<Result<Run, StaleRunError>> {
    const doc = await this.runs.findOneAndUpdate(
      casFilter(previous),
      replaceKeepingLateness(next),
      { returnDocument: 'after' },
    );

    return doc ? ok(fromRunDocument(doc)) : err(staleRun(previous.id));
  }

  countByStatus(jobId: JobId, statuses: readonly RunStatus[]): Promise<number> {
    return this.runs.countDocuments({ jobId, status: { $in: [...statuses] } });
  }

  async findByStatus(jobId: JobId, statuses: readonly RunStatus[]): Promise<readonly Run[]> {
    const docs = await this.runs
      .find({ jobId, status: { $in: [...statuses] } })
      .sort({ _id: 1 })
      .toArray();

    return docs.map(fromRunDocument);
  }

  countHoldingSlot(key: string): Promise<number> {
    return this.runs.countDocuments({ status: 'running', rateLimitKey: key });
  }

  async markSlotHeld(run: RunningRun, key: string): Promise<boolean> {
    const res = await this.runs.updateOne(
      { _id: run.id, status: 'running', 'lease.workerId': run.lease.workerId },
      { $set: { rateLimitKey: key } },
    );

    return res.matchedCount === 1;
  }

  async acknowledge(ids: readonly RunId[], at: Date): Promise<number> {
    const res = await this.runs.updateMany(
      { _id: { $in: [...ids] }, status: { $in: [...FAILURE_LIKE_STATUSES] }, acknowledgedAt: null },
      { $set: { acknowledgedAt: at } },
    );

    return res.modifiedCount;
  }

  async findLateCandidates(p: { now: Date; limit: number }) {
    const docs = await this.runs
      .find({ status: { $in: ['pending', 'running'] }, late: false, slaDeadline: { $lte: p.now } })
      .sort({ slaDeadline: 1 })
      .limit(p.limit)
      .toArray();

    return docs
      .map(fromRunDocument)
      .filter((run) => run.status === 'pending' || run.status === 'running');
  }

  async updateSla(run: PendingRun | RunningRun, update: SlaUpdate): Promise<boolean> {
    const res = await this.runs.updateOne(
      { _id: run.id, status: run.status, late: false, slaDeadline: run.slaDeadline },
      {
        $set: {
          late: update.late,
          lateReasons: [...update.lateReasons],
          slaDeadline: update.slaDeadline,
        },
      },
    );

    return res.matchedCount === 1;
  }

  async prune(jobId: JobId, keep: { succeeded: number; failed: number }): Promise<number> {
    let deleted = 0;
    for (const [statuses, count] of pruneGroups(keep)) {
      const stale = await this.runs
        .find({ jobId, status: { $in: [...statuses] } }, { projection: { _id: 1 } })
        .sort({ _id: -1 })
        .skip(count)
        .toArray();
      if (stale.length > 0) {
        const res = await this.runs.deleteMany({ _id: { $in: stale.map((d) => d._id) } });
        deleted += res.deletedCount;
      }
    }

    return deleted;
  }
}

export class MongoRunQueue implements RunQueue {
  constructor(private readonly runs: Collection<RunDocument>) {}

  async claimNext(p: {
    workerId: string;
    now: Date;
    leaseMs: number;
  }): Promise<RunningRun | undefined> {
    const startDeadlineMissed = {
      $and: [{ $eq: [{ $type: '$slaDeadline' }, 'date'] }, { $lte: ['$slaDeadline', p.now] }],
    };
    const durationDeadline = {
      $cond: [{ $isNumber: '$slaMaxDurationMs' }, { $add: [p.now, '$slaMaxDurationMs'] }, null],
    };
    const doc = await this.runs.findOneAndUpdate(
      { status: 'pending', availableAt: { $lte: p.now } },
      [
        {
          $set: {
            status: 'running',
            startedAt: p.now,
            lease: {
              workerId: { $literal: p.workerId },
              until: new Date(p.now.getTime() + p.leaseMs),
            },
            cancelRequested: false,
            rateLimitKey: null,
            updatedAt: p.now,
            slaDeadline: {
              $cond: [
                { $eq: ['$late', true] },
                null,
                { $cond: [startDeadlineMissed, '$slaDeadline', durationDeadline] },
              ],
            },
          },
        },
        { $unset: ['availableAt', 'overlapSlot'] },
      ],
      { sort: { availableAt: 1 }, returnDocument: 'after' },
    );

    return doc ? fromRunningDocument(doc) : undefined;
  }

  async renewLease(p: { runId: RunId; workerId: string; until: Date }) {
    const doc = await this.runs.findOneAndUpdate(
      { _id: p.runId, status: 'running', 'lease.workerId': p.workerId },
      { $set: { 'lease.until': p.until } },
      { returnDocument: 'after', projection: { cancelRequested: 1 } },
    );
    const cancelRequested = doc !== null && 'cancelRequested' in doc && doc.cancelRequested;

    return { renewed: doc !== null, cancelRequested };
  }

  async requestCancel(runId: RunId): Promise<boolean> {
    const res = await this.runs.updateOne(
      { _id: runId, status: 'running' },
      { $set: { cancelRequested: true } },
    );

    return res.matchedCount === 1;
  }

  async findExpired(p: { now: Date; limit: number }): Promise<readonly RunningRun[]> {
    const docs = await this.runs
      .find({ status: 'running', 'lease.until': { $lt: p.now } })
      .limit(p.limit)
      .toArray();

    return docs.map(fromRunningDocument);
  }

  async acquireExecution(run: RunningRun): Promise<boolean> {
    const claimed = await unlessDuplicateKey(
      () =>
        this.runs.updateOne(
          { _id: run.id, status: 'running', 'lease.workerId': run.lease.workerId },
          { $set: { overlapSlot: overlapSlotKey(run.jobId, 'exec') } },
        ),
      () => false,
    );

    return claimed.isOk() && claimed.value.matchedCount === 1;
  }

  async buffer(
    previous: RunningRun,
    next: PendingRun,
  ): Promise<Result<PendingRun, StaleRunError | DomainError<'buffer_full'>>> {
    const replaced = await unlessDuplicateKey(
      () =>
        this.runs.replaceOne(casFilter(previous), {
          ...toRunDocument(next),
          overlapSlot: overlapSlotKey(next.jobId, 'buffer'),
        }),
      () => bufferFull(next.jobId),
    );
    if (replaced.isErr()) {
      return err(replaced.error);
    }

    return replaced.value.matchedCount === 1 ? ok(next) : err(staleRun(previous.id));
  }
}
