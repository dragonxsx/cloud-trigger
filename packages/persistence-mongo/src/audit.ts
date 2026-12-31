import {
  AuditEntry,
  type AuditLog,
  type AuditQuery,
  type Page,
  lowestAuditEntryId,
} from '@cloud-trigger/core';
import type { Collection, Db, Filter } from 'mongodb';

import { findNewestFirstPage } from './cursor.js';
import { type Stored, documentParser, toDocument } from './documents.js';
import { dropTtlIndex, ensureTtlIndex } from './ttl.js';

export type AuditDocument = Stored<AuditEntry>;

const fromDocument = documentParser(AuditEntry);

const RETENTION_INDEX = 'retention';

export class MongoAuditLog implements AuditLog {
  static readonly collectionName = 'audit_entries';

  constructor(private readonly entries: Collection<AuditDocument>) {}

  static async ensureIndexes(db: Db, retentionDays: number | null): Promise<void> {
    await db.collection<AuditDocument>(MongoAuditLog.collectionName).createIndexes([
      { key: { 'actor.kind': 1, 'actor.id': 1, _id: -1 }, name: 'actor' },
      { key: { action: 1, _id: -1 }, name: 'action' },
      { key: { 'resource.type': 1, 'resource.id': 1, _id: -1 }, name: 'resource' },
      { key: { 'outcome.status': 1, _id: -1 }, name: 'outcome' },
    ]);
    if (retentionDays === null) {
      await dropTtlIndex(db, MongoAuditLog.collectionName, RETENTION_INDEX);
    } else {
      await ensureTtlIndex(db, MongoAuditLog.collectionName, {
        name: RETENTION_INDEX,
        key: { at: 1 },
        days: retentionDays,
      });
    }
  }

  async record(entries: readonly AuditEntry[]): Promise<void> {
    if (entries.length > 0) {
      await this.entries.insertMany(entries.map(toDocument));
    }
  }

  list(query: AuditQuery): Promise<Page<AuditEntry>> {
    const filter: Filter<AuditDocument> = {
      ...(query.actorKind !== undefined && { 'actor.kind': query.actorKind }),
      ...(query.actorId !== undefined && { 'actor.id': query.actorId }),
      ...(query.action !== undefined && { action: query.action }),
      ...(query.resourceType !== undefined && { 'resource.type': query.resourceType }),
      ...(query.resourceId !== undefined && { 'resource.id': query.resourceId }),
      ...(query.outcome !== undefined && { 'outcome.status': query.outcome }),
      ...((query.from !== undefined || query.to !== undefined) && {
        $and: [
          ...(query.from ? [{ _id: { $gte: lowestAuditEntryId(query.from) } }] : []),
          ...(query.to
            ? [{ _id: { $lt: lowestAuditEntryId(new Date(query.to.getTime() + 1)) } }]
            : []),
        ],
      }),
    };

    return findNewestFirstPage(this.entries, filter, query, fromDocument);
  }
}
