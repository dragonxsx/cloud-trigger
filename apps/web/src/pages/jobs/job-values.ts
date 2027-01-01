import { isRecord } from '@cloud-trigger/core';
import type { FormErrors, UseFormReturnType } from '@mantine/form';
import { deepEquals } from '@rjsf/utils';

import type { JobCreateInput, JobDto, ProviderDto } from '../../lib/api';
import { countOf, duration } from '../../lib/format';
import { missingNotificationFields, missingProviderConfig } from '../../lib/missing-config';

export type JobFormValues = Pick<
  JobDto,
  | 'name'
  | 'description'
  | 'tags'
  | 'enabled'
  | 'groupId'
  | 'environment'
  | 'trigger'
  | 'input'
  | 'target'
  | 'notifications'
  | 'policy'
> & {
  version?: number;
};

export type JobForm = UseFormReturnType<
  JobFormValues,
  (values: JobFormValues) => JobCreateInput & { expectedVersion?: number }
>;

export const blankJob: JobFormValues = {
  name: '',
  description: '',
  tags: [],
  enabled: true,
  groupId: null,
  environment: null,
  trigger: { type: 'cron', config: { expression: '*/5 * * * *', timezone: 'UTC' }, jitterMs: 0 },
  input: { type: 'static', config: { format: 'none' } },
  target: { type: 'http', config: { method: 'POST', url: 'https://' } },
  notifications: [],
  policy: {},
};

export const jobValidator =
  (providers: readonly ProviderDto[]) =>
  (values: JobFormValues): FormErrors => ({
    ...(values.name.trim() === '' && { name: 'Required' }),
    ...missingProviderConfig(providers, 'trigger', values.trigger, 'trigger.config'),
    ...missingProviderConfig(providers, 'target', values.target, 'target.config'),
    ...missingProviderConfig(providers, 'input', values.input, 'input.config'),
    ...missingNotificationFields(providers, values.notifications, 'notifications'),
  });

export const JOB_PANELS = ['details', 'payload', 'notifications', 'reliability'] as const;
export type JobPanel = (typeof JOB_PANELS)[number];

const PANEL_PATHS: Record<JobPanel, readonly string[]> = {
  details: ['description', 'tags', 'groupId', 'environment', 'enabled'],
  payload: ['input'],
  notifications: ['notifications'],
  reliability: ['policy', 'trigger.jitterMs'],
};

const isAt = (path: string, prefix: string): boolean =>
  path === prefix || path.startsWith(`${prefix}.`);

export const panelsWithErrors = (errors: FormErrors): JobPanel[] => {
  const paths = Object.entries(errors).flatMap(([path, message]) => (message ? [path] : []));

  return JOB_PANELS.filter((panel) =>
    PANEL_PATHS[panel].some((prefix) => paths.some((path) => isAt(path, prefix))),
  );
};

const countSettings = (value: unknown): number => {
  if (isRecord(value)) {
    return Object.values(value).reduce<number>((total, item) => total + countSettings(item), 0);
  }

  return value === undefined ? 0 : 1;
};

export const changedPanels = (values: JobFormValues): JobPanel[] => {
  const changed: Record<JobPanel, boolean> = {
    details:
      values.description !== '' ||
      values.tags.length > 0 ||
      values.groupId !== null ||
      values.environment !== null ||
      !values.enabled,
    payload: !deepEquals(values.input, blankJob.input),
    notifications: values.notifications.length > 0,
    reliability: countSettings(values.policy) > 0 || values.trigger.jitterMs > 0,
  };

  return JOB_PANELS.filter((panel) => changed[panel]);
};

const joined = (parts: readonly (string | false | undefined)[], empty: string): string => {
  const text = parts.filter((part) => typeof part === 'string' && part !== '').join(' · ');

  return text === '' ? empty : text;
};

export const detailsSummary = (
  values: Pick<JobFormValues, 'description' | 'tags' | 'enabled' | 'environment'>,
  groupName: string | undefined,
  environmentName: string | undefined,
): string =>
  joined(
    [
      !values.enabled && 'Disabled',
      groupName,
      values.environment !== null && (environmentName ?? values.environment),
      values.tags.length > 0 && countOf(values.tags.length, 'tag'),
      values.description !== '' && 'has a description',
    ],
    'No group, environment or tags',
  );

const STATIC_PAYLOADS: Readonly<Record<string, string>> = {
  none: 'No payload',
  json: 'Fixed JSON payload',
  text: 'Fixed text payload',
};

export const payloadSummary = (
  input: JobFormValues['input'],
  providerName: string | undefined,
): string => {
  const format = isRecord(input.config) ? input.config['format'] : undefined;
  const fixed =
    input.type === 'static' && typeof format === 'string' ? STATIC_PAYLOADS[format] : undefined;

  return fixed ?? providerName ?? input.type;
};

interface GroupDefaults {
  readonly name: string;
  readonly defaultNotifications: readonly unknown[];
}

export const notificationsSummary = (own: number, group: GroupDefaults | undefined): string =>
  joined(
    [
      own > 0 && countOf(own, 'notification'),
      group !== undefined &&
        group.defaultNotifications.length > 0 &&
        `${String(group.defaultNotifications.length)} from the ${group.name} group`,
    ],
    'No notifications',
  );

export const reliabilitySummary = (
  policy: JobFormValues['policy'],
  jitterMs: number,
  groupName: string | undefined,
): string => {
  const own = countSettings(policy);

  return joined(
    [
      own > 0
        ? `${countOf(own, 'setting')} changed`
        : groupName === undefined
          ? 'Default settings'
          : `Inherits from the ${groupName} group`,
      jitterMs > 0 && `random delay up to ${duration(jitterMs)}`,
    ],
    '',
  );
};
