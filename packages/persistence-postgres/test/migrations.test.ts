import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { type Run, failureKeyOf } from '@cloud-trigger/core';
import { encodeDoc } from '@cloud-trigger/persistence-sql';
import { makeFailureKeySamples } from '@cloud-trigger/testing';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { createPostgresPersistence } from '../src/index.js';

let container: StartedPostgreSqlContainer;

beforeAll(async () => {
  container = await new PostgreSqlContainer(
    process.env['POSTGRES_IMAGE'] ?? 'postgres:18-alpine',
  ).start();
}, 180_000);

afterAll(() => container.stop());

const FAILURE_KEY_MIGRATION = 8;
const Journal = z.looseObject({ entries: z.array(z.looseObject({ idx: z.number() })) });

const copyMigrationsBefore = (idx: number, dir: string): void => {
  cpSync(fileURLToPath(new URL('../drizzle', import.meta.url)), dir, { recursive: true });
  const path = join(dir, 'meta/_journal.json');
  const journal = Journal.parse(JSON.parse(readFileSync(path, 'utf8')));
  const entries = journal.entries.filter((entry) => entry.idx < idx);
  writeFileSync(path, JSON.stringify({ ...journal, entries }));
};

describe('postgres failure key migration', () => {
  it('gives runs stored before the column existed the key new runs get', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ct-postgres-migration-'));
    const url = container.getConnectionUri();
    const raw = postgres(url, { max: 1, onnotice: () => undefined });
    const persistence = createPostgresPersistence({ url });
    try {
      copyMigrationsBefore(FAILURE_KEY_MIGRATION, dir);
      await migrate(drizzle(raw), { migrationsFolder: dir });
      const insertLegacy = (run: Run, doc: string) =>
        raw.unsafe(
          `INSERT INTO runs (id, job_id, status, reason, scheduled_at, cancel_requested, late,
            late_reasons, created_at, updated_at, doc)
          VALUES ($1, $2, $3, 'scheduled', 0, 0, 0, '[]', 0, 0, $4::jsonb)`,
          [run.id, run.jobId, run.status, doc],
        );
      const samples = makeFailureKeySamples();
      const asText = makeFailureKeySamples();
      for (const run of samples) {
        await insertLegacy(run, encodeDoc(run));
      }
      for (const run of asText) {
        await insertLegacy(run, JSON.stringify(encodeDoc(run)));
      }
      await persistence.migrate();

      const rows = await raw`SELECT id, failure_key FROM runs ORDER BY id`;
      expect([...rows]).toEqual(
        [...samples, ...asText].map((run) => ({ id: run.id, failure_key: failureKeyOf(run) })),
      );
    } finally {
      await persistence.close();
      await raw.end();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
