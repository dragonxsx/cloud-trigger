import type { AuditLog, Clock } from '@cloud-trigger/core';

import { auditActorOf } from '../../audit/api-audit.js';
import { OncePerWindow } from '../../audit/limits.js';
import type { Api } from '../shared/api.js';

const VIEW_WINDOW_MS = 10 * 60_000;

export interface AuditLogRouterDeps {
  readonly api: Api;
  readonly auditLog: AuditLog;
  readonly clock: Clock;
}

export const auditLogHandlers = ({ api, auditLog, clock }: AuditLogRouterDeps) => {
  const views = new OncePerWindow(VIEW_WINDOW_MS);

  return {
    list: api.auditLog.list.handler(async ({ input, context }) => {
      const page = await auditLog.list(input);
      const { kind, id, name } = auditActorOf(context.principal);
      if (!views.isFirst(`${kind}:${id ?? name}`, clock.now())) {
        context.audit.skip();
      }

      return { items: [...page.items], nextCursor: page.nextCursor, total: page.total };
    }),
  };
};

export class AuditLogRouter {
  constructor(readonly handlers: ReturnType<typeof auditLogHandlers>) {}
}
