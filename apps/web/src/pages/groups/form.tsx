import {
  ColorInput,
  NumberInput,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import type { FormErrors, UseFormReturnType } from '@mantine/form';
import { IconColorPicker } from '@tabler/icons-react';
import type { ReactNode } from 'react';

import { EnvironmentSelect } from '../../components/EnvironmentSelect';
import { GROUP_SWATCHES } from '../../components/GroupChip';
import { NotificationRulesEditor } from '../../components/NotificationRulesEditor';
import { PolicyFields } from '../../components/PolicyFields';
import type { GroupDto, ProviderDto, client } from '../../lib/api';
import { DEFAULT_SETTINGS_PLACEHOLDER } from '../../lib/environments';
import { fieldError } from '../../lib/errors';
import { missingNotificationFields } from '../../lib/missing-config';
import { useProviders } from '../../lib/providers';
import { useClearStaleErrors } from '../../lib/stale-errors';

type GroupSpecDto = Parameters<typeof client.groups.create>[0];

export type GroupFormValues = Pick<
  GroupDto,
  | 'name'
  | 'color'
  | 'description'
  | 'environment'
  | 'defaultPolicy'
  | 'defaultNotifications'
  | 'rateLimit'
> & { version?: number };

export type GroupForm = UseFormReturnType<
  GroupFormValues,
  (values: GroupFormValues) => GroupSpecDto & { expectedVersion?: number }
>;

export const blankGroup: GroupFormValues = {
  name: '',
  color: GROUP_SWATCHES[0],
  description: '',
  environment: null,
  defaultPolicy: {},
  defaultNotifications: [],
  rateLimit: null,
};

export const toGroupSpec = ({
  version,
  ...v
}: GroupFormValues): GroupSpecDto & { expectedVersion?: number } => ({
  name: v.name,
  color: v.color,
  description: v.description,
  environment: v.environment,
  defaultPolicy: v.defaultPolicy,
  defaultNotifications: v.defaultNotifications,
  rateLimit: v.rateLimit,
  ...(version !== undefined && { expectedVersion: version }),
});

export const groupValidator =
  (providers: readonly ProviderDto[]) =>
  (values: GroupFormValues): FormErrors => ({
    ...(values.name.trim() === '' && { name: 'Enter a name' }),
    ...missingNotificationFields(providers, values.defaultNotifications, 'defaultNotifications'),
  });

const rateLimitOf = (perSecond: number | undefined, maxConcurrent: number | undefined) =>
  perSecond === undefined && maxConcurrent === undefined
    ? null
    : {
        ...(perSecond !== undefined && { perSecond }),
        ...(maxConcurrent !== undefined && { maxConcurrent }),
      };

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Stack className="ct-panel" p="lg" spacing="md">
      <div>
        <Title order={2} size="h4">
          {title}
        </Title>
        {hint && (
          <Text size="sm" color="dimmed">
            {hint}
          </Text>
        )}
      </div>
      {children}
    </Stack>
  );
}

export function GroupFormFields({ form }: { form: GroupForm }) {
  const providers = useProviders();
  const notifiers = (providers.data ?? []).filter((p) => p.kind === 'notifier');
  const { values, errors } = form;
  useClearStaleErrors(form);
  const perSecond = values.rateLimit?.perSecond;
  const maxConcurrent = values.rateLimit?.maxConcurrent;

  return (
    <Stack spacing="lg">
      <Section title="Basics">
        <SimpleGrid cols={2} breakpoints={[{ maxWidth: 'sm', cols: 1 }]}>
          <TextInput label="Name" required {...form.getInputProps('name')} />
          <ColorInput
            label="Colour"
            format="hex"
            swatches={[...GROUP_SWATCHES]}
            swatchesPerRow={7}
            eyeDropperIcon={<IconColorPicker size={16} title="Pick a colour from the screen" />}
            {...form.getInputProps('color')}
          />
        </SimpleGrid>
        <EnvironmentSelect
          description="Used by member jobs that don't set their own environment."
          placeholder={DEFAULT_SETTINGS_PLACEHOLDER}
          value={values.environment}
          onChange={(environment) => form.setFieldValue('environment', environment)}
          error={fieldError(errors, 'environment')}
        />
        <Textarea label="Description" autosize minRows={2} {...form.getInputProps('description')} />
      </Section>

      <Section
        title="Flow control"
        hint="Shared by every job in the group, across all worker replicas. Throttled runs wait without using an attempt."
      >
        <SimpleGrid cols={2} breakpoints={[{ maxWidth: 'sm', cols: 1 }]}>
          <NumberInput
            label="Runs started per second"
            placeholder="Unlimited"
            min={0.01}
            precision={2}
            step={1}
            value={perSecond}
            error={fieldError(errors, 'rateLimit.perSecond')}
            onChange={(v) => form.setFieldValue('rateLimit', rateLimitOf(v, maxConcurrent))}
          />
          <NumberInput
            label="Runs at once"
            placeholder="Unlimited"
            min={1}
            value={maxConcurrent}
            error={fieldError(errors, 'rateLimit.maxConcurrent')}
            onChange={(v) => form.setFieldValue('rateLimit', rateLimitOf(perSecond, v))}
          />
        </SimpleGrid>
      </Section>

      <Section
        title="Default policy"
        hint="Member jobs inherit these settings unless they set their own."
      >
        <PolicyFields
          policy={values.defaultPolicy}
          errors={errors}
          path="defaultPolicy"
          onChange={(policy) => form.setFieldValue('defaultPolicy', policy)}
        />
      </Section>

      <Section
        title="Default notifications"
        hint="Sent for every member job, in addition to the job's own notifications."
      >
        <NotificationRulesEditor
          rules={values.defaultNotifications}
          providers={notifiers}
          errors={errors}
          path="defaultNotifications"
          onChange={(rules) => form.setFieldValue('defaultNotifications', rules)}
        />
      </Section>
    </Stack>
  );
}
