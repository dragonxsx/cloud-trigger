import {
  Accordion,
  Alert,
  List,
  MultiSelect,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
  Title,
} from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { IconAlertCircle, IconInfoCircle } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { sentenceCase } from 'change-case';
import cronstrue from 'cronstrue';
import { type ReactNode, useMemo, useState } from 'react';
import { z } from 'zod';

import { ConnectedProviderPicker } from '../../components/ConnectedProviderPicker';
import { EnvironmentSelect } from '../../components/EnvironmentSelect';
import { NotificationRulesEditor } from '../../components/NotificationRulesEditor';
import { PolicyFields } from '../../components/PolicyFields';
import { ProviderConfigForm } from '../../components/ProviderConfigForm';
import { type JobCreateInput, type ProviderDto, orpc } from '../../lib/api';
import { CHAIN_TRIGGERS } from '../../lib/chaining';
import {
  environmentLabel,
  inheritedEnvironmentPlaceholder,
  useEnvironments,
} from '../../lib/environments';
import {
  type ConfigIssueDto,
  configIssues,
  configIssuesFor,
  errorMessage,
  fieldError,
  firstErrorAt,
} from '../../lib/errors';
import { dateTime, dateTimeWithLocal } from '../../lib/format';
import { useGroups } from '../../lib/groups';
import { triggerZone } from '../../lib/job-summary';
import { holdsKeptSecret } from '../../lib/kept-secrets';
import { useProviders } from '../../lib/providers';
import { useClearStaleErrors, useLatchedOpen } from '../../lib/stale-errors';
import {
  type JobForm,
  type JobFormValues,
  type JobPanel,
  detailsSummary,
  notificationsSummary,
  panelsWithErrors,
  payloadSummary,
  reliabilitySummary,
} from './job-values';

export const toSpec = ({
  version,
  ...v
}: JobFormValues): JobCreateInput & { expectedVersion?: number } => ({
  name: v.name,
  description: v.description,
  tags: v.tags,
  enabled: v.enabled,
  groupId: v.groupId,
  environment: v.environment,
  trigger: v.trigger,
  input: v.input,
  target: v.target,
  notifications: v.notifications,
  policy: v.policy,
  ...(version !== undefined && { expectedVersion: version }),
});

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Stack className="ct-panel" p="lg" spacing="md">
      <div>
        <Title order={2} size="h5">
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

const withPlaceholderName = (spec: JobCreateInput): JobCreateInput => ({
  ...spec,
  name: spec.name.trim() || 'Untitled job',
});

const CronConfig = z.object({ expression: z.string() });
const CronError = z.string().catch('');

const CRON_PART: Record<string, string> = {
  seconds: 'Seconds',
  minutes: 'Minute',
  hours: 'Hour',
  DOM: 'Day of month',
  month: 'Month',
  DOW: 'Day of week',
  year: 'Year',
};

const cronProblem = (expression: string): string | undefined => {
  try {
    cronstrue.toString(expression);

    return undefined;
  } catch (e) {
    const text = CronError.parse(e instanceof Error ? e.message : e).replace(/^Error: /, '');
    const range = /^(\w+) part must be >= (\d+) and <= (\d+)$/.exec(text);
    if (range) {
      const [, part = '', min = '', max = ''] = range;

      return `${CRON_PART[part] ?? sentenceCase(part)} must be between ${min} and ${max}`;
    }

    return text === '' ? undefined : text;
  }
};

const issueLabel = (path: string): string => {
  const last = path.split('.').findLast((segment) => !/^\d+$/.test(segment)) ?? path;

  return last === '' ? 'Schedule' : sentenceCase(last);
};

const TRIGGER_CONFIG = 'trigger.config';

function previewIssues(error: unknown, spec: JobCreateInput): ConfigIssueDto[] {
  const { trigger } = spec;

  return configIssues(error).flatMap((issue) => {
    if (holdsKeptSecret(spec, issue.path)) {
      return [];
    }
    const cron = trigger.type === 'cron' ? CronConfig.safeParse(trigger.config) : undefined;
    const specific =
      issue.path === `${TRIGGER_CONFIG}.expression` && cron?.success
        ? cronProblem(cron.data.expression)
        : undefined;

    return specific === undefined ? issue : { ...issue, message: specific };
  });
}

const triggerIssues = (issues: readonly ConfigIssueDto[]): ConfigIssueDto[] =>
  issues.flatMap((issue) =>
    issue.path.startsWith(TRIGGER_CONFIG)
      ? [{ ...issue, path: issue.path.slice(TRIGGER_CONFIG.length).replace(/^\./, '') }]
      : [],
  );

function useSchedulePreview(spec: JobCreateInput) {
  const [debounced] = useDebouncedValue(withPlaceholderName(spec), 400);

  return useQuery(orpc.jobs.validate.queryOptions({ input: debounced, retry: false }));
}

type SchedulePreviewQuery = ReturnType<typeof useSchedulePreview>;

function SchedulePreview({
  preview,
  issues,
  zone,
}: {
  preview: SchedulePreviewQuery;
  issues: readonly ConfigIssueDto[];
  zone: string | undefined;
}) {
  if (preview.isError && issues.length === 0 && configIssues(preview.error).length > 0) {
    return (
      <Text color="dimmed" size="sm">
        No preview while a saved secret is hidden. Saving keeps the secret as it is.
      </Text>
    );
  }
  if (preview.isError) {
    return (
      <Alert color="red" icon={<IconAlertCircle size={18} />} title="Fix these before saving">
        {issues.length > 0 ? (
          <List size="sm">
            {issues.map((i) => (
              <List.Item key={i.path}>
                <b>{issueLabel(i.path)}</b>: {i.message}
              </List.Item>
            ))}
          </List>
        ) : (
          errorMessage(preview.error)
        )}
      </Alert>
    );
  }
  if (!preview.data) {
    return (
      <Text color="dimmed" size="sm">
        Checking schedule…
      </Text>
    );
  }

  return (
    <Stack spacing="xs">
      <Text weight={600}>{preview.data.description}</Text>
      {preview.data.nextFireTimes.length === 0 ? (
        <Text size="sm" color="dimmed">
          This schedule will not fire again.
        </Text>
      ) : (
        <List size="sm" spacing={2}>
          {preview.data.nextFireTimes.map((t) => (
            <List.Item key={t}>
              {zone === undefined ? dateTime(t) : dateTimeWithLocal(t, zone)}
            </List.Item>
          ))}
        </List>
      )}
      {preview.data.lint.map((l) => (
        <Alert
          key={l.message}
          p="xs"
          icon={<IconInfoCircle size={16} />}
          color={l.severity === 'error' ? 'red' : l.severity === 'warning' ? 'orange' : 'gray'}
        >
          <Text size="sm">{l.message}</Text>
        </Alert>
      ))}
    </Stack>
  );
}

const PANEL_STYLES = {
  item: {
    '&, &[data-active]': {
      background: 'var(--ct-surface)',
      borderColor: 'var(--ct-line)',
    },
  },
};

interface JobPanelView {
  readonly id: JobPanel;
  readonly title: string;
  readonly summary: string;
  readonly hint?: string;
  readonly content: ReactNode;
}

export function JobFormFields({
  form,
  initiallyOpen = [],
}: {
  form: JobForm;
  initiallyOpen?: readonly JobPanel[];
}) {
  const providers = useProviders();
  const isChained = CHAIN_TRIGGERS.has(form.values.trigger.type);
  const [chained, setChained] = useState(isChained);
  if (isChained && !chained) {
    setChained(true);
  }
  const byKind = useMemo(() => {
    const all = providers.data ?? [];
    const of = (kind: ProviderDto['kind']) => all.filter((p) => p.kind === kind);

    return {
      trigger: of('trigger').filter(({ type }) => chained || !CHAIN_TRIGGERS.has(type)),
      input: of('input'),
      target: of('target'),
      notifier: of('notifier'),
    };
  }, [providers.data, chained]);
  const { groups } = useGroups();
  const { values, errors } = form;
  useClearStaleErrors(form);
  const invalidPanels = panelsWithErrors(errors);
  const [openPanels, setOpenPanels] = useLatchedOpen(invalidPanels, form, initiallyOpen);
  const group = groups.find((g) => g.id === values.groupId);
  const environments = useEnvironments();
  const environment = environments.data?.find((e) => e.key === values.environment);
  const spec = useMemo(() => toSpec(values), [values]);
  const preview = useSchedulePreview(spec);
  const issuesFromPreview = useMemo(
    () => (preview.isError ? previewIssues(preview.error, spec) : []),
    [preview.isError, preview.error, spec],
  );
  const savedTriggerIssues = configIssuesFor(errors, 'trigger');
  const triggerConfigIssues = [
    ...savedTriggerIssues,
    ...triggerIssues(issuesFromPreview).filter(
      (issue) => !savedTriggerIssues.some((saved) => saved.path === issue.path),
    ),
  ];

  const panels: readonly JobPanelView[] = [
    {
      id: 'details',
      title: 'Details',
      summary: detailsSummary(
        values,
        group?.name,
        environment ? environmentLabel(environment) : undefined,
      ),
      content: (
        <>
          <SimpleGrid cols={2} breakpoints={[{ maxWidth: 'sm', cols: 1 }]}>
            <Select
              label="Group"
              description="Groups supply default policies, notifications and rate limits."
              placeholder="No group"
              clearable
              searchable
              data={groups.map((g) => ({ value: g.id, label: g.name }))}
              value={values.groupId}
              onChange={(id) =>
                form.setFieldValue('groupId', groups.find((g) => g.id === id)?.id ?? null)
              }
              error={fieldError(errors, 'groupId')}
            />
            <EnvironmentSelect
              description="Which environment's connection settings this job uses, such as staging or production."
              placeholder={inheritedEnvironmentPlaceholder(
                group?.environment ?? null,
                environments.data ?? [],
              )}
              value={values.environment}
              onChange={(next) => form.setFieldValue('environment', next)}
              error={fieldError(errors, 'environment')}
            />
          </SimpleGrid>
          <MultiSelect
            label="Tags"
            data={values.tags}
            value={values.tags}
            searchable
            creatable
            getCreateLabel={(q) => `Add “${q}”`}
            onCreate={(q) => q}
            onChange={(tags) => form.setFieldValue('tags', tags)}
            placeholder="Type to add"
            error={firstErrorAt(errors, 'tags')}
          />
          <Textarea
            label="Description"
            autosize
            minRows={2}
            {...form.getInputProps('description')}
          />
          <Switch
            label="Enabled"
            description="When off, the job never runs on its schedule. To stop it for a while, use Pause on the job page instead."
            {...form.getInputProps('enabled', { type: 'checkbox' })}
          />
        </>
      ),
    },
    {
      id: 'payload',
      title: 'What it sends',
      hint: 'The payload passed to the target on each run.',
      summary: payloadSummary(
        values.input,
        byKind.input.find((p) => p.type === values.input.type)?.displayName,
      ),
      content: (
        <ProviderConfigForm
          label="Payload"
          providers={byKind.input}
          type={values.input.type}
          config={values.input.config}
          configIssues={configIssuesFor(errors, 'input')}
          onTypeChange={(type) => form.setFieldValue('input', { type, config: {} })}
          onConfigChange={(config) => form.setFieldValue('input.config', config)}
        />
      ),
    },
    {
      id: 'notifications',
      title: 'Notifications',
      hint: 'Delivered through a retried outbox. Webhooks carry an Idempotency-Key header.',
      summary: notificationsSummary(values.notifications.length, group),
      content: (
        <NotificationRulesEditor
          rules={values.notifications}
          providers={byKind.notifier}
          errors={errors}
          path="notifications"
          onChange={(rules) => form.setFieldValue('notifications', rules)}
        />
      ),
    },
    {
      id: 'reliability',
      title: 'Reliability',
      hint: 'How runs are spread, retried, overlapped, caught up and held to service levels.',
      summary: reliabilitySummary(values.policy, values.trigger.jitterMs, group?.name),
      content: (
        <>
          <NumberInput
            label="Random delay (ms)"
            description="Spreads load: each run starts up to this much later, never past the next run."
            min={0}
            value={values.trigger.jitterMs}
            onChange={(jitterMs) => form.setFieldValue('trigger.jitterMs', jitterMs ?? 0)}
            error={fieldError(errors, 'trigger.jitterMs')}
          />
          <PolicyFields
            policy={values.policy}
            inherited={group?.defaultPolicy}
            inheritedFrom={group ? `the ${group.name} group` : undefined}
            errors={errors}
            onChange={(policy) => form.setFieldValue('policy', policy)}
          />
        </>
      ),
    },
  ];

  return (
    <Stack spacing="lg">
      <Section title="Basics">
        <TextInput label="Name" required {...form.getInputProps('name')} />
      </Section>

      <SimpleGrid cols={2} spacing="lg" breakpoints={[{ maxWidth: 'md', cols: 1 }]}>
        <Section
          title="When it runs"
          {...(!chained && {
            hint: 'To run something after another job, open that job and use Add a step.',
          })}
        >
          <ConnectedProviderPicker
            kind="trigger"
            providers={byKind.trigger}
            value={values.trigger}
            configIssues={triggerConfigIssues}
            connectionError={fieldError(errors, 'trigger.connection.key')}
            endpointError={fieldError(errors, 'trigger.connection.endpoint')}
            onChange={(trigger) =>
              form.setFieldValue('trigger', { ...trigger, jitterMs: values.trigger.jitterMs })
            }
          />
        </Section>
        <Section
          title="Upcoming runs"
          hint="Calculated by the server from the settings on this page."
        >
          <SchedulePreview
            preview={preview}
            issues={issuesFromPreview}
            zone={triggerZone(values.trigger)}
          />
        </Section>
      </SimpleGrid>

      <Section
        title="Where it goes"
        hint="Pick a saved connection to reuse its address and credentials, or reference secrets as {{secret:NAME}} instead of pasting them."
      >
        <ConnectedProviderPicker
          kind="target"
          providers={byKind.target}
          value={values.target}
          configIssues={configIssuesFor(errors, 'target')}
          connectionError={fieldError(errors, 'target.connection.key')}
          endpointError={fieldError(errors, 'target.connection.endpoint')}
          onChange={(target) => form.setFieldValue('target', target)}
        />
      </Section>

      <Accordion
        multiple
        variant="separated"
        order={2}
        value={openPanels}
        onChange={setOpenPanels}
        transitionDuration={0}
        styles={PANEL_STYLES}
      >
        {panels.map(({ id, title, summary, hint, content }) => (
          <Accordion.Item key={id} value={id}>
            <Accordion.Control>
              <Text weight={600}>{title}</Text>
              <Text size="sm" color="dimmed" sx={{ overflowWrap: 'anywhere' }}>
                {summary}
                {invalidPanels.includes(id) && (
                  <Text span color="red" ml="xs">
                    Needs attention
                  </Text>
                )}
              </Text>
            </Accordion.Control>
            <Accordion.Panel>
              <Stack spacing="md">
                {hint !== undefined && (
                  <Text size="sm" color="dimmed">
                    {hint}
                  </Text>
                )}
                {content}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
    </Stack>
  );
}
