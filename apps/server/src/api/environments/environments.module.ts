import { EnvironmentService } from '@cloud-trigger/engine';
import { Module } from '@nestjs/common';

import { AuditSnapshots } from '../../audit/snapshots.js';
import { factoryProvider } from '../../common/tokens.js';
import { EngineModule } from '../../engine/engine.module.js';
import { ApiSharedModule, ORPC_API } from '../shared/api-shared.module.js';
import { EnvironmentsRouter, environmentsHandlers } from './environments.router.js';

@Module({
  imports: [ApiSharedModule, EngineModule],
  providers: [
    factoryProvider(
      EnvironmentsRouter,
      [ORPC_API, EnvironmentService, AuditSnapshots],
      (api, environmentService, snapshots) =>
        new EnvironmentsRouter(environmentsHandlers({ api, environmentService, snapshots })),
    ),
  ],
  exports: [EnvironmentsRouter],
})
export class EnvironmentsModule {}
