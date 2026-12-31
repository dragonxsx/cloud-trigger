import type { GroupService } from '@cloud-trigger/engine';

import type { AuditSnapshots } from '../../audit/snapshots.js';
import { type Api, toApiError } from '../shared/api.js';
import type { JobRedactor } from '../shared/redaction.js';

export interface GroupsRouterDeps {
  readonly api: Api;
  readonly groupService: GroupService;
  readonly redactor: JobRedactor;
  readonly snapshots: AuditSnapshots;
}

export const groupsHandlers = ({ api, groupService, redactor, snapshots }: GroupsRouterDeps) => {
  const groups = api.groups;
  const redact = redactor.redactGroup.bind(redactor);

  return {
    list: groups.list.handler(async ({ input }) => {
      const page = await groupService.list(input);

      return { items: page.items.map(redact), nextCursor: page.nextCursor, total: page.total };
    }),

    get: groups.get.handler(async ({ input, errors }) => {
      const group = await groupService.get(input.id);
      if (!group) {
        throw errors.NOT_FOUND({ message: `Group ${input.id} not found` });
      }

      return redact(group);
    }),

    create: groups.create.handler(async ({ input, context, errors }) => {
      const created = await groupService.create(input);
      if (created.isErr()) {
        throw toApiError(errors, created.error);
      }

      context.audit.succeeded({
        resource: { id: created.value.id, name: created.value.name },
        changes: snapshots.group(undefined, created.value),
      });

      return redact(created.value);
    }),

    update: groups.update.handler(async ({ input, context, errors }) => {
      const { id, expectedVersion, ...spec } = input;
      const previous = await groupService.get(id);
      if (!previous) {
        throw errors.NOT_FOUND({ message: `Group ${id} not found` });
      }
      context.audit.describe({ resource: { name: previous.name } });
      const updated = await groupService.update(
        id,
        redactor.restoreGroup(spec, previous),
        expectedVersion,
      );
      if (updated.isErr()) {
        throw toApiError(errors, updated.error);
      }

      context.audit.succeeded({ changes: snapshots.group(previous, updated.value) });

      return redact(updated.value);
    }),

    delete: groups.delete.handler(async ({ input, context, errors }) => {
      const previous = await groupService.get(input.id);
      context.audit.describe({ resource: { name: previous?.name ?? null } });
      const deleted = await groupService.delete(input.id);
      if (deleted.isErr()) {
        throw toApiError(errors, deleted.error);
      }

      context.audit.succeeded({ changes: snapshots.group(previous, undefined) });

      return { deleted: true };
    }),
  };
};

export class GroupsRouter {
  constructor(readonly handlers: ReturnType<typeof groupsHandlers>) {}
}
