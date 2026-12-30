import type { NestExpressApplication } from '@nestjs/platform-express';

import type { AppConfig } from '../../config/config.js';

export const trustConfiguredProxy = (app: NestExpressApplication, config: AppConfig): void => {
  if (config.TRUST_PROXY !== undefined) {
    app.set('trust proxy', config.TRUST_PROXY);
  }
};
