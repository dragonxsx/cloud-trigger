import type { EnvironmentService } from '@cloud-trigger/engine';

import type { AuditSnapshots } from '../../audit/snapshots.js';
import { type Api, toApiError } from '../shared/api.js';

export interface EnvironmentsRouterDeps {
  readonly api: Api;
  readonly environmentService: EnvironmentService;
  readonly snapshots: AuditSnapshots;
}

export const environmentsHandlers = ({
  api,
  environmentService,
  snapshots,
}: EnvironmentsRouterDeps) => {
  const environments = api.environments;

  return {
    list: environments.list.handler(async ({ input }) => {
      const page = await environmentService.list(input);

      return { ...page, items: [...page.items] };
    }),

    create: environments.create.handler(async ({ input, context, errors }) => {
      const created = await environmentService.create(input);
      if (created.isErr()) {
        throw toApiError(errors, created.error);
      }

      context.audit.succeeded({
        resource: { id: created.value.key, name: created.value.name },
        changes: snapshots.environment(undefined, created.value),
      });

      return created.value;
    }),

    get: environments.get.handler(async ({ input, errors }) => {
      const environment = await environmentService.get(input.key);
      if (environment.isErr()) {
        throw toApiError(errors, environment.error);
      }

      return environment.value;
    }),

    update: environments.update.handler(async ({ input, context, errors }) => {
      const { expectedVersion, ...spec } = input;
      const previous = (await environmentService.get(spec.key)).unwrapOr(undefined);
      context.audit.describe({ resource: { name: previous?.name ?? null } });
      const updated = await environmentService.update(spec.key, spec, expectedVersion);
      if (updated.isErr()) {
        throw toApiError(errors, updated.error);
      }

      context.audit.succeeded({ changes: snapshots.environment(previous, updated.value) });

      return updated.value;
    }),

    delete: environments.delete.handler(async ({ input, context, errors }) => {
      const previous = (await environmentService.get(input.key)).unwrapOr(undefined);
      context.audit.describe({ resource: { name: previous?.name ?? null } });
      const deleted = await environmentService.delete(input.key);
      if (deleted.isErr()) {
        throw toApiError(errors, deleted.error);
      }

      context.audit.succeeded({ changes: snapshots.environment(previous, undefined) });

      return { deleted: true };
    }),
  };
};

export class EnvironmentsRouter {
  constructor(readonly handlers: ReturnType<typeof environmentsHandlers>) {}
}
