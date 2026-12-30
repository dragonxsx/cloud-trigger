import { GroupService } from '@cloud-trigger/engine';
import { Module } from '@nestjs/common';

import { AuditSnapshots } from '../../audit/snapshots.js';
import { factoryProvider } from '../../common/tokens.js';
import { EngineModule } from '../../engine/engine.module.js';
import { ApiSharedModule, ORPC_API } from '../shared/api-shared.module.js';
import { JobRedactor } from '../shared/redaction.js';
import { GroupsRouter, groupsHandlers } from './groups.router.js';

@Module({
  imports: [ApiSharedModule, EngineModule],
  providers: [
    factoryProvider(
      GroupsRouter,
      [ORPC_API, GroupService, JobRedactor, AuditSnapshots],
      (api, groupService, redactor, snapshots) =>
        new GroupsRouter(groupsHandlers({ api, groupService, redactor, snapshots })),
    ),
  ],
  exports: [GroupsRouter],
})
export class GroupsModule {}
