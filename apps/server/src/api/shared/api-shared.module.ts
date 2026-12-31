import { ProviderRegistry } from '@cloud-trigger/core';
import { AuditRecorder } from '@cloud-trigger/engine';
import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';

import { ApiAudit } from '../../audit/api-audit.js';
import { captureRequestOrigin } from '../../audit/request-origin.js';
import { AuditSnapshots } from '../../audit/snapshots.js';
import { AuthModule } from '../../auth/auth.module.js';
import { Authenticator } from '../../auth/authenticator.js';
import { factoryProvider, injectionToken, token } from '../../common/tokens.js';
import { EngineModule } from '../../engine/engine.module.js';
import { CLOCK } from '../../infra/providers/providers.module.js';
import { AppMetrics } from '../../infra/telemetry/metrics.js';
import { type Api, createApi } from './api.js';
import { JobRedactor } from './redaction.js';

export const ORPC_API = token<Api>('ORPC_API');

@Module({
  imports: [AuthModule, EngineModule],
  providers: [
    factoryProvider(
      ApiAudit,
      [AuditRecorder, CLOCK, AppMetrics],
      (recorder, clock, metrics) => new ApiAudit(recorder, clock, metrics),
    ),
    factoryProvider(AuditSnapshots, [ProviderRegistry], (registry) => new AuditSnapshots(registry)),
    factoryProvider(ORPC_API, [Authenticator, ApiAudit], (authenticator, audit) =>
      createApi({ authenticator, audit }),
    ),
    factoryProvider(JobRedactor, [ProviderRegistry], (registry) => new JobRedactor(registry)),
  ],
  exports: [AuthModule, injectionToken(ORPC_API), JobRedactor, AuditSnapshots],
})
export class ApiSharedModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(captureRequestOrigin).forRoutes('{*path}');
  }
}
