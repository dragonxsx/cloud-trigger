import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_RETENTION, failureKeyOf } from '@cloud-trigger/core';
import { encodeDoc } from '@cloud-trigger/persistence-sql';
import {
  at,
  describePersistenceContract,
  makeAuditEntry,
  makeFailureKeySamples,
  makeWorkflow,
  makeWorkflowRun,
} from '@cloud-trigger/testing';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createSqlitePersistence } from '../src/index.js';
import { type TestSqlite, startTestSqlite } from '../src/testing.js';

let db: TestSqlite;

beforeAll(async () => {
  db = await startTestSqlite();
});

afterAll(() => db.stop());

describePersistenceContract('sqlite', {
  ports: () => db.persistence,
  reset: () => db.clear(),
});

describe('sqlite single-node guard', () => {
  it('refuses a second process on the same database', async () => {
    const second = createSqlitePersistence({ path: db.path });
    await expect(second.migrate()).rejects.toThrow(/single node/);
    await second.close();
  });
});

describe('sqlite retention sweep', () => {
  it('deletes finished workflow runs past run retention and keeps running ones', async () => {
    await db.clear();
    const { workflowRuns } = db.persistence;
    const workflow = makeWorkflow();
    const running = makeWorkflowRun(workflow);
    const old = { ...makeWorkflowRun(workflow), status: 'succeeded' as const, finishedAt: at(0) };
    const recent = {
      ...makeWorkflowRun(workflow),
      status: 'failed' as const,
      finishedAt: at(29 * 86_400_000),
    };
    for (const run of [running, old, recent]) {
      await workflowRuns.insert(run);
    }
    await db.persistence.sweep(at(31 * 86_400_000));
    expect(await workflowRuns.get(old.id)).toBeUndefined();
    expect(await workflowRuns.get(recent.id)).toEqual(recent);
    expect(await workflowRuns.get(running.id)).toEqual(running);
  });
});

const sweptWith = async (auditDays: number | null) => {
  const persistence = createSqlitePersistence({
    path: ':memory:',
    retention: { ...DEFAULT_RETENTION, auditDays },
  });
  await persistence.migrate();
  const old = makeAuditEntry({ at: at(0), action: 'old' });
  const recent = makeAuditEntry({ at: at(9 * 86_400_000), action: 'recent' });
  await persistence.auditLog.record([old, recent]);
  await persistence.sweep(at(10 * 86_400_000));
  const { items } = await persistence.auditLog.list({ limit: 10 });
  await persistence.close();

  return items.map((entry) => entry.action);
};

describe('sqlite audit retention', () => {
  it('sweeps audit entries only when a retention is set', async () => {
    expect(await sweptWith(null)).toEqual(['recent', 'old']);
    expect(await sweptWith(2)).toEqual(['recent']);
  });
});

describe('sqlite legacy workflow run backfill', () => {
  const FinishedAt = z.object({ finished_at: z.number().nullable() });

  it('backfills finished_at once, then stops scanning after the backlog drains', async () => {
    const legacyDb = await startTestSqlite();
    const raw = new Database(legacyDb.path);
    const finishedAtOf = (id: string) =>
      FinishedAt.parse(raw.prepare('SELECT finished_at FROM workflow_runs WHERE id = ?').get(id))
        .finished_at;
    const insertLegacy = async () => {
      const run = {
        ...makeWorkflowRun(makeWorkflow()),
        status: 'succeeded' as const,
        finishedAt: at(0),
      };
      await legacyDb.persistence.workflowRuns.insert(run);
      raw.prepare('UPDATE workflow_runs SET finished_at = NULL WHERE id = ?').run(run.id);

      return run;
    };
    try {
      const legacy = await insertLegacy();
      await legacyDb.persistence.sweep(at(0));
      expect(finishedAtOf(legacy.id)).toBe(at(0).getTime());

      const late = await insertLegacy();
      await legacyDb.persistence.sweep(at(0));
      expect(finishedAtOf(late.id)).toBeNull();
    } finally {
      raw.close();
      await legacyDb.stop();
    }
  });
});

const FAILURE_KEY_MIGRATION = 7;
const Journal = z.looseObject({ entries: z.array(z.looseObject({ idx: z.number() })) });

const copyMigrationsBefore = (idx: number, dir: string): void => {
  cpSync(fileURLToPath(new URL('../drizzle', import.meta.url)), dir, { recursive: true });
  const path = join(dir, 'meta/_journal.json');
  const journal = Journal.parse(JSON.parse(readFileSync(path, 'utf8')));
  const entries = journal.entries.filter((entry) => entry.idx < idx);
  writeFileSync(path, JSON.stringify({ ...journal, entries }));
};

describe('sqlite failure key migration', () => {
  it('gives runs stored before the column existed the key new runs get', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ct-sqlite-migration-'));
    const path = join(dir, 'test.db');
    const raw = new Database(path);
    const persistence = createSqlitePersistence({ path });
    try {
      copyMigrationsBefore(FAILURE_KEY_MIGRATION, join(dir, 'drizzle'));
      migrate(drizzle(raw), { migrationsFolder: join(dir, 'drizzle') });
      const samples = makeFailureKeySamples();
      const insert = raw.prepare(`
        INSERT INTO runs (id, job_id, status, reason, scheduled_at, cancel_requested, late,
          late_reasons, created_at, updated_at, doc)
        VALUES (?, ?, ?, 'scheduled', 0, 0, 0, '[]', 0, 0, ?)`);
      for (const run of samples) {
        insert.run(run.id, run.jobId, run.status, encodeDoc(run));
      }
      await persistence.migrate();

      expect(raw.prepare('SELECT id, failure_key FROM runs ORDER BY id').all()).toEqual(
        samples.map((run) => ({ id: run.id, failure_key: failureKeyOf(run) })),
      );
    } finally {
      await persistence.close();
      raw.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
