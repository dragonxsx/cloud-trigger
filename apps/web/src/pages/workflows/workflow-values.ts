import { NodeKey, topologicalOrder } from '@cloud-trigger/core';
import type { FormErrors, UseFormReturnType } from '@mantine/form';

import type { ProviderDto, WorkflowFromJobInput, WorkflowSpecDto } from '../../lib/api';
import { missingNotificationFields, missingProviderConfig } from '../../lib/missing-config';
import {
  type EdgeOutcome,
  type WorkflowLink,
  type WorkflowStep,
  blankInline,
  pairTaken,
} from '../../lib/workflow-edit';

type Schedule = NonNullable<WorkflowSpecDto['schedule']>;

type FromJob = Omit<WorkflowFromJobInput, 'workflow'>;

type WorkflowSave = WorkflowSpecDto & { expectedVersion?: number; fromJob?: FromJob };

export interface WorkflowFormValues {
  name: string;
  description: string;
  enabled: boolean;
  environment: string | null;
  nodes: WorkflowStep[];
  edges: WorkflowLink[];
  schedule: Schedule | null;
  overlap: NonNullable<WorkflowSpecDto['overlap']>;
  fromJob?: FromJob;
  version?: number;
}

export type WorkflowForm = UseFormReturnType<
  WorkflowFormValues,
  (values: WorkflowFormValues) => WorkflowSave
>;

export const TIME_TRIGGERS = new Set(['cron', 'interval', 'rrule', 'once']);

export const OUTCOMES: { value: EdgeOutcome; label: string }[] = [
  { value: 'succeeded', label: 'succeeds' },
  { value: 'failed', label: 'fails' },
  { value: 'any', label: 'finishes either way' },
];

export const blankWorkflow: WorkflowFormValues = {
  name: '',
  description: '',
  enabled: true,
  environment: null,
  nodes: [blankInline('first')],
  edges: [],
  schedule: null,
  overlap: 'allow',
};

export const toWorkflowSpec = ({
  version,
  fromJob,
  ...values
}: WorkflowFormValues): WorkflowSave => ({
  name: values.name,
  description: values.description,
  enabled: values.enabled,
  environment: values.environment,
  nodes: values.nodes,
  edges: values.edges,
  schedule: values.schedule,
  overlap: values.overlap,
  ...(fromJob !== undefined && { fromJob }),
  ...(version !== undefined && { expectedVersion: version }),
});

export const keyIssue = (
  key: string,
  nodes: readonly WorkflowStep[],
  index: number,
): string | undefined => {
  if (key === '') {
    return 'Enter a key';
  }
  if (!NodeKey.safeParse(key).success) {
    return 'Use lowercase letters, digits, "-" and "_", starting with a letter or digit';
  }
  if (nodes.some((node, i) => i !== index && node.key === key)) {
    return `Another step already uses "${key}"`;
  }

  return undefined;
};

export function validateWorkflow(
  values: WorkflowFormValues,
  providers: readonly ProviderDto[] = [],
): FormErrors {
  const errors: FormErrors = {};
  if (values.name.trim() === '') {
    errors['name'] = 'Enter a name';
  }
  const keys = new Set(values.nodes.map((node) => node.key));
  values.nodes.forEach((node, index) => {
    const issue = keyIssue(node.key, values.nodes, index);
    if (issue !== undefined) {
      errors[`nodes.${index}.key`] = issue;
    }
    if (node.kind === 'job' && node.jobId === '') {
      errors[`nodes.${index}.jobId`] = 'Pick a job';
    }
    if (node.kind === 'workflow' && node.workflowId === '') {
      errors[`nodes.${index}.workflowId`] = 'Pick a workflow';
    }
    if (node.kind === 'inline') {
      const { target, input, notifications = [] } = node.job;
      Object.assign(
        errors,
        missingProviderConfig(providers, 'target', target, `nodes.${index}.job.target.config`),
        input &&
          missingProviderConfig(providers, 'input', input, `nodes.${index}.job.input.config`),
        missingNotificationFields(providers, notifications, `nodes.${index}.job.notifications`),
      );
    }
  });
  values.edges.forEach((edge, index) => {
    if (!keys.has(edge.from)) {
      errors[`edges.${index}.from`] = 'Pick a step';
    }
    if (!keys.has(edge.to)) {
      errors[`edges.${index}.to`] = 'Pick a step';
    } else if (edge.from === edge.to) {
      errors[`edges.${index}.to`] = "A step can't run after itself";
    } else if (pairTaken(values.edges, edge.from, edge.to, index)) {
      errors[`edges.${index}.to`] = `Another edge already links ${edge.from} to ${edge.to}`;
    }
  });
  const graph = {
    nodes: values.nodes.map((node) => ({ key: node.key, kind: 'approval' as const })),
    edges: values.edges,
  };
  if (Object.keys(errors).length === 0 && topologicalOrder(graph) === null) {
    errors['edges'] = 'The edges form a loop. Remove one so every step can start.';
  }

  const { fromJob } = values;
  if (
    fromJob !== undefined &&
    !values.nodes.some((node) => node.key === fromJob.step && node.kind === 'inline')
  ) {
    errors['edges'] =
      `The step "${fromJob.step}" is the job you are expanding. Undo to bring it back.`;
  }

  if (values.schedule) {
    Object.assign(
      errors,
      missingProviderConfig(providers, 'trigger', values.schedule, 'schedule.config'),
    );
  }

  return errors;
}

export const workflowValidator =
  (providers: readonly ProviderDto[]) =>
  (values: WorkflowFormValues): FormErrors =>
    validateWorkflow(values, providers);
