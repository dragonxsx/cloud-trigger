import { defineEventTrigger } from '@cloud-trigger/core';
import { z } from 'zod';

import { outcomeMatches, outcomesSchema } from './outcomes.js';

export const AfterWorkflowConfig = z.object({
  workflowId: z.uuidv7().meta({
    title: 'Upstream workflow',
    widget: 'workflow',
    description: 'Runs when this workflow finishes.',
  }),
  on: outcomesSchema('Which upstream outcomes start a run.'),
});

export const afterWorkflowTrigger = defineEventTrigger({
  type: 'after_workflow',
  displayName: 'After a workflow',
  description:
    'Runs when a workflow finishes. Its run is available as {{ parent.workflowName }} and {{ parent.status }}.',
  configSchema: AfterWorkflowConfig,
  matches: (config, event) =>
    event.kind === 'workflow_finished' &&
    event.workflowId === config.workflowId &&
    outcomeMatches(config.on, event.status),
  upstream: (config) => [{ workflowId: config.workflowId, path: 'workflowId' }],
  describe: (config) => `After workflow ${config.workflowId.slice(-8)} ${config.on.join(' or ')}`,
});
