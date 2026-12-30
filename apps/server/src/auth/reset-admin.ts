import { randomBytes } from 'node:crypto';

import { type Persistence, type User, newUserId, systemClock } from '@cloud-trigger/core';

import type { AuditSink } from '../audit/api-audit.js';
import { cliEntry } from '../audit/cli-audit.js';
import { compareAuthMethods, compareUsers } from '../audit/snapshots.js';
import { argon2PasswordHasher } from './passwords.js';

export interface AdminReset {
  readonly password: string;
  readonly enabledLocal: boolean;
}

export async function resetAdmin(
  persistence: Persistence,
  username: string,
  audit: AuditSink,
): Promise<AdminReset> {
  const settings = await persistence.authSettings.get();
  if (settings === undefined) {
    throw new Error('Setup has not been completed; use the setup wizard instead');
  }
  const password = randomBytes(15).toString('base64url');
  const passwordHash = await argon2PasswordHasher.hash(password);
  const now = systemClock.now();
  const existing = await persistence.users.findByUsername(username);
  if (!existing) {
    const admin: User = {
      id: newUserId(),
      username,
      passwordHash,
      scopes: ['admin'],
      disabled: false,
      tokenVersion: 0,
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    (await persistence.users.insert(admin))._unsafeUnwrap();
    await audit.record(
      cliEntry({
        action: 'user.create',
        resource: { type: 'user', id: admin.id, name: username },
        ...compareUsers(undefined, admin),
      }),
    );
  } else {
    const updated = await persistence.users.update(
      {
        ...existing,
        passwordHash,
        scopes: existing.scopes.includes('admin') ? existing.scopes : [...existing.scopes, 'admin'],
        disabled: false,
        tokenVersion: existing.tokenVersion + 1,
        version: existing.version + 1,
        updatedAt: now,
      },
      existing.version,
    );
    if (updated.isErr()) {
      throw new Error(updated.error.message);
    }
    await audit.record(
      cliEntry({
        action: 'user.reset_password',
        resource: { type: 'user', id: existing.id, name: existing.username },
        ...compareUsers(existing, updated.value),
      }),
    );
  }
  if (settings.local.enabled) {
    return { password, enabledLocal: false };
  }
  const enabled = await persistence.authSettings.update(
    {
      ...settings,
      local: { ...settings.local, enabled: true },
      version: settings.version + 1,
      updatedAt: now,
    },
    settings.version,
  );
  if (enabled.isErr()) {
    throw new Error(enabled.error.message);
  }
  await audit.record(
    cliEntry({
      action: 'auth_settings.update',
      resource: { type: 'auth_settings', id: null, name: null },
      ...compareAuthMethods(settings, enabled.value),
    }),
  );

  return { password, enabledLocal: true };
}
