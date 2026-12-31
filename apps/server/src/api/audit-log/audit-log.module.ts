import { Module } from '@nestjs/common';

import { factoryProvider } from '../../common/tokens.js';
import { PERSISTENCE } from '../../infra/persistence/persistence.module.js';
import { CLOCK } from '../../infra/providers/providers.module.js';
import { ApiSharedModule, ORPC_API } from '../shared/api-shared.module.js';
import { AuditLogRouter, auditLogHandlers } from './audit-log.router.js';

@Module({
  imports: [ApiSharedModule],
  providers: [
    factoryProvider(
      AuditLogRouter,
      [ORPC_API, PERSISTENCE, CLOCK],
      (api, { auditLog }, clock) => new AuditLogRouter(auditLogHandlers({ api, auditLog, clock })),
    ),
  ],
  exports: [AuditLogRouter],
})
export class AuditLogModule {}
