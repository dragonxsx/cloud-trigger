import {
  AuditEntry,
  type AuditLog,
  type AuditQuery,
  type Page,
  lowestAuditEntryId,
} from '@cloud-trigger/core';
import { sql } from 'drizzle-orm';

import { docParser } from './codec.js';
import { and, newestFirstPage } from './query.js';
import { insertInto } from './rows.js';
import type { SqlSession } from './session.js';

const equals = (column: string, value: string | undefined) =>
  value === undefined ? undefined : sql`${sql.raw(column)} = ${value}`;

const entryFromRow = docParser(AuditEntry);

export class SqlAuditLog implements AuditLog {
  constructor(private readonly session: SqlSession) {}

  async record(entries: readonly AuditEntry[]): Promise<void> {
    await this.session.transaction(async () => {
      for (const entry of entries) {
        await this.session.run(
          insertInto(this.session, 'audit_entries', {
            id: entry.id,
            at: entry.at,
            actor_kind: entry.actor.kind,
            actor_id: entry.actor.id,
            action: entry.action,
            resource_type: entry.resource.type,
            resource_id: entry.resource.id,
            outcome: entry.outcome.status,
            doc: entry,
          }),
        );
      }
    });
  }

  list(query: AuditQuery): Promise<Page<AuditEntry>> {
    return newestFirstPage(
      this.session,
      sql`audit_entries`,
      and([
        equals('actor_kind', query.actorKind),
        equals('actor_id', query.actorId),
        equals('action', query.action),
        equals('resource_type', query.resourceType),
        equals('resource_id', query.resourceId),
        equals('outcome', query.outcome),
        query.from && sql`id >= ${lowestAuditEntryId(query.from)}`,
        query.to && sql`id < ${lowestAuditEntryId(new Date(query.to.getTime() + 1))}`,
      ]),
      query,
      entryFromRow,
    );
  }

  async expire(before: Date): Promise<void> {
    await this.session.run(sql`DELETE FROM audit_entries WHERE id < ${lowestAuditEntryId(before)}`);
  }
}
