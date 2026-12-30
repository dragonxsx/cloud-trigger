import type { ApiKey, AuthSettings, User } from '@cloud-trigger/core';

import type { AuditSnapshots } from '../../audit/snapshots.js';
import type { AccessService } from '../../auth/access-service.js';
import { type Api, toApiError } from '../shared/api.js';

export interface AccessRouterDeps {
  readonly api: Api;
  readonly access: AccessService;
  readonly snapshots: AuditSnapshots;
}

const settingsView = (settings: AuthSettings) => ({
  local: settings.local,
  oidc: settings.oidc,
  anonymous: settings.anonymous,
  version: settings.version,
  updatedAt: settings.updatedAt,
});

const userView = ({ passwordHash: _hash, tokenVersion: _tokens, ...user }: User) => user;

const apiKeyView = ({ hash: _hash, ...key }: ApiKey) => key;

export const accessHandlers = ({ api, access, snapshots }: AccessRouterDeps) => ({
  authSettings: {
    get: api.authSettings.get.handler(async ({ errors }) => {
      const settings = await access.getSettings();
      if (settings.isErr()) {
        throw toApiError(errors, settings.error);
      }

      return settingsView(settings.value);
    }),
    update: api.authSettings.update.handler(async ({ input, context, errors }) => {
      const { expectedVersion, ...methods } = input;
      const previous = await access.getSettings();
      const updated = await access.updateSettings(methods, expectedVersion);
      if (updated.isErr()) {
        throw toApiError(errors, updated.error);
      }
      context.audit.succeeded({
        changes: snapshots.authMethods(previous.unwrapOr(undefined), updated.value),
      });

      return settingsView(updated.value);
    }),
    rotateSessionSecret: api.authSettings.rotateSessionSecret.handler(async ({ errors }) => {
      const rotated = await access.rotateSessionSecret();
      if (rotated.isErr()) {
        throw toApiError(errors, rotated.error);
      }

      return settingsView(rotated.value);
    }),
  },

  users: {
    list: api.users.list.handler(async ({ input }) => {
      const page = await access.listUsers(input);

      return { items: page.items.map(userView), nextCursor: page.nextCursor, total: page.total };
    }),
    create: api.users.create.handler(async ({ input, context, errors }) => {
      const created = await access.createUser(input);
      if (created.isErr()) {
        throw toApiError(errors, created.error);
      }
      context.audit.succeeded({
        resource: { id: created.value.id, name: created.value.username },
        changes: snapshots.user(undefined, created.value),
      });

      return userView(created.value);
    }),
    get: api.users.get.handler(async ({ input, errors }) => {
      const user = await access.getUser(input.id);
      if (user.isErr()) {
        throw toApiError(errors, user.error);
      }

      return userView(user.value);
    }),
    update: api.users.update.handler(async ({ input, context, errors }) => {
      const previous = (await access.getUser(input.id)).unwrapOr(undefined);
      context.audit.describe({ resource: { name: previous?.username ?? null } });
      const updated = await access.updateUser(input);
      if (updated.isErr()) {
        throw toApiError(errors, updated.error);
      }
      context.audit.succeeded({ changes: snapshots.user(previous, updated.value) });

      return userView(updated.value);
    }),
    delete: api.users.delete.handler(async ({ input, context, errors }) => {
      const previous = (await access.getUser(input.id)).unwrapOr(undefined);
      context.audit.describe({ resource: { name: previous?.username ?? null } });
      const deleted = await access.deleteUser(input.id);
      if (deleted.isErr()) {
        throw toApiError(errors, deleted.error);
      }
      if (deleted.value) {
        context.audit.succeeded({ changes: snapshots.user(previous, undefined) });
      } else {
        context.audit.skip();
      }

      return { deleted: deleted.value };
    }),
    resetPassword: api.users.resetPassword.handler(async ({ input, context, errors }) => {
      const updated = await access.resetPassword(input.id, input.password);
      if (updated.isErr()) {
        throw toApiError(errors, updated.error);
      }
      context.audit.succeeded({ resource: { name: updated.value.username } });

      return userView(updated.value);
    }),
  },

  apiKeys: {
    list: api.apiKeys.list.handler(async () => (await access.listApiKeys()).map(apiKeyView)),
    create: api.apiKeys.create.handler(async ({ input, context, errors }) => {
      const created = await access.createApiKey(input);
      if (created.isErr()) {
        throw toApiError(errors, created.error);
      }
      const { apiKey, key } = created.value;
      context.audit.succeeded({
        resource: { id: apiKey.id, name: apiKey.name },
        changes: snapshots.apiKey(undefined, apiKey),
      });

      return { ...apiKeyView(apiKey), key };
    }),
    revoke: api.apiKeys.revoke.handler(async ({ input, context }) => {
      const apiKey = (await access.listApiKeys()).find((key) => key.id === input.id);
      const revoked = await access.revokeApiKey(input.id);
      if (revoked) {
        context.audit.succeeded({
          resource: { name: apiKey?.name ?? null },
          changes: snapshots.apiKey(apiKey, undefined),
        });
      } else {
        context.audit.skip();
      }

      return { revoked };
    }),
  },
});

export class AccessRouter {
  constructor(readonly handlers: ReturnType<typeof accessHandlers>) {}
}
