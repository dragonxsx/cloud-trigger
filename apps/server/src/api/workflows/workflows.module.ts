import { JobService, WorkflowService } from '@cloud-trigger/engine';
import { Module } from '@nestjs/common';

import { AuditSnapshots } from '../../audit/snapshots.js';
import { factoryProvider } from '../../common/tokens.js';
import { EngineModule } from '../../engine/engine.module.js';
import { ApiSharedModule, ORPC_API } from '../shared/api-shared.module.js';
import { JobRedactor } from '../shared/redaction.js';
import { WorkflowsRouter, workflowRunsHandlers, workflowsHandlers } from './workflows.router.js';

@Module({
  imports: [ApiSharedModule, EngineModule],
  providers: [
    factoryProvider(
      WorkflowsRouter,
      [ORPC_API, WorkflowService, JobService, JobRedactor, AuditSnapshots],
      (api, workflowService, jobService, redactor, snapshots) => {
        const deps = { api, workflowService, jobService, redactor, snapshots };

        return new WorkflowsRouter(workflowsHandlers(deps), workflowRunsHandlers(deps));
      },
    ),
  ],
  exports: [WorkflowsRouter],
})
export class WorkflowsModule {}
