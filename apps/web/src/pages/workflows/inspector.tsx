import {
  Accordion,
  ActionIcon,
  Anchor,
  Button,
  Group,
  NumberInput,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
  Title,
  Tooltip,
} from '@mantine/core';
import { showNotification } from '@mantine/notifications';
import { IconPlus, IconTrash, IconX } from '@tabler/icons-react';
import { type ReactNode, useState } from 'react';

import { ConnectedProviderPicker } from '../../components/ConnectedProviderPicker';
import { EnvironmentSelect } from '../../components/EnvironmentSelect';
import { NotificationRulesEditor } from '../../components/NotificationRulesEditor';
import { PolicyFields } from '../../components/PolicyFields';
import { ProviderConfigForm } from '../../components/ProviderConfigForm';
import { AddStepMenu } from '../../components/workflow-canvas/AddStepMenu';
import { EDGE_STYLE } from '../../components/workflow-canvas/edges';
import { KIND_LABEL } from '../../components/workflow-canvas/StepNode';
import type { CanvasSelection } from '../../components/workflow-canvas/types';
import type { ProviderDto } from '../../lib/api';
import { DEFAULT_SETTINGS_PLACEHOLDER } from '../../lib/environments';
import { configIssuesFor, fieldError } from '../../lib/errors';
import { useGroupsById } from '../../lib/groups';
import { useLatchedOpen } from '../../lib/stale-errors';
import {
  type EdgeOutcome,
  type WorkflowStep,
  blankStep,
  canConnect,
} from '../../lib/workflow-edit';
import { notificationsSummary, reliabilitySummary } from '../jobs/job-values';
import type { WorkflowEditor } from './use-workflow-editor';
import { OUTCOMES, TIME_TRIGGERS, type WorkflowForm, keyIssue } from './workflow-values';

export const STEP_KEY_INPUT_ID = 'workflow-step-key';

export interface InspectorProviders {
  readonly input: ProviderDto[];
  readonly target: ProviderDto[];
  readonly notifier: ProviderDto[];
  readonly start: ProviderDto[];
}

interface InspectorProps {
  readonly form: WorkflowForm;
  readonly editor: WorkflowEditor;
  readonly selection: CanvasSelection;
  readonly providers: InspectorProviders;
  readonly jobs: { value: string; label: string }[];
  readonly workflows: { value: string; label: string }[];
  readonly onNavigate: (selection: CanvasSelection) => void;
  readonly onRenamed: (key: string) => void;
}

function PanelHeader({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: ReactNode;
  subtitle: string;
  onClose?: () => void;
  children?: ReactNode;
}) {
  return (
    <Group position="apart" align="flex-start" noWrap>
      <div style={{ minWidth: 0 }}>
        <Title order={2} size="h4" sx={{ overflowWrap: 'anywhere' }}>
          {title}
        </Title>
        <Text size="sm" color="dimmed">
          {subtitle}
        </Text>
      </div>
      <Group spacing={4} noWrap>
        {children}
        {onClose && (
          <Tooltip label="Close (Esc)" withinPortal>
            <ActionIcon
              variant="subtle"
              aria-label="Close and show workflow settings"
              onClick={onClose}
            >
              <IconX size={18} />
            </ActionIcon>
          </Tooltip>
        )}
      </Group>
    </Group>
  );
}

const OVERLAPS: { value: 'allow' | 'forbid'; label: string }[] = [
  { value: 'allow', label: 'Start anyway' },
  { value: 'forbid', label: 'Skip this start' },
];

const DEFAULT_START = { type: 'cron', config: { expression: '0 9 * * 1-5' }, jitterMs: 0 };

function WorkflowSettings({
  form,
  providers,
}: {
  form: WorkflowForm;
  providers: InspectorProviders;
}) {
  const { values } = form;

  return (
    <Stack spacing="md">
      <PanelHeader
        title="Workflow settings"
        subtitle="Click a step or an edge on the canvas to edit it."
      />
      <TextInput label="Name" required {...form.getInputProps('name')} />
      <Textarea label="Description" autosize minRows={2} {...form.getInputProps('description')} />
      <EnvironmentSelect
        description="Used by inline steps that don't set their own, and by the trigger's connection."
        placeholder={DEFAULT_SETTINGS_PLACEHOLDER}
        value={values.environment}
        onChange={(environment) => form.setFieldValue('environment', environment)}
        error={fieldError(form.errors, 'environment')}
      />
      <Switch label="Enabled" {...form.getInputProps('enabled', { type: 'checkbox' })} />
      <Stack spacing="xs">
        <Switch
          label="Start automatically"
          description="On a schedule, from a webhook or queue, or after another job or workflow. It can always be started by hand."
          checked={values.schedule !== null}
          onChange={(event) =>
            form.setFieldValue('schedule', event.currentTarget.checked ? DEFAULT_START : null)
          }
        />
        {values.schedule && (
          <ConnectedProviderPicker
            kind="trigger"
            providers={providers.start}
            value={values.schedule}
            configIssues={configIssuesFor(form.errors, 'schedule')}
            connectionError={fieldError(form.errors, 'schedule.connection.key')}
            endpointError={fieldError(form.errors, 'schedule.connection.endpoint')}
            onChange={(trigger) =>
              form.setFieldValue('schedule', {
                ...trigger,
                jitterMs: values.schedule?.jitterMs ?? 0,
              })
            }
          />
        )}
        {values.schedule && TIME_TRIGGERS.has(values.schedule.type) && (
          <>
            <NumberInput
              label="Random delay (ms)"
              description="The first steps start up to this much later, never past the next start."
              min={0}
              value={values.schedule.jitterMs ?? 0}
              error={fieldError(form.errors, 'schedule.jitterMs')}
              onChange={(jitterMs) => form.setFieldValue('schedule.jitterMs', jitterMs ?? 0)}
            />
            <Select
              label="If an earlier run is still active"
              data={OVERLAPS}
              value={values.overlap}
              error={fieldError(form.errors, 'overlap')}
              onChange={(next) => {
                const overlap = OVERLAPS.find(({ value }) => value === next);
                if (overlap) {
                  form.setFieldValue('overlap', overlap.value);
                }
              }}
            />
          </>
        )}
      </Stack>
    </Stack>
  );
}

function StepKeyInput({
  form,
  editor,
  index,
  node,
  onRenamed,
}: {
  form: WorkflowForm;
  editor: WorkflowEditor;
  index: number;
  node: WorkflowStep;
  onRenamed: (key: string) => void;
}) {
  const [draft, setDraft] = useState({ base: node.key, value: node.key });
  const value = draft.base === node.key ? draft.value : node.key;
  const issue = value === node.key ? undefined : keyIssue(value, form.values.nodes, index);
  const expanding = form.values.fromJob?.step === node.key;
  const hasHistory = form.values.version !== undefined && node.kind === 'inline';
  const commit = () => {
    if (value === node.key) {
      return;
    }
    if (issue !== undefined) {
      setDraft({ base: node.key, value: node.key });
      showNotification({ color: 'orange', title: `Kept the key "${node.key}"`, message: issue });

      return;
    }
    editor.renameStep(node.key, value);
    onRenamed(value);
  };

  return (
    <TextInput
      id={STEP_KEY_INPUT_ID}
      label="Key"
      description={
        expanding
          ? 'This step is the job you are expanding. Its key is set when you save.'
          : hasHistory
            ? 'Edges follow when you rename. A new key starts a new job with no run history.'
            : 'Edges follow when you rename'
      }
      disabled={expanding}
      required
      value={value}
      error={issue ?? fieldError(form.errors, `nodes.${index}.key`)}
      onChange={(event) => setDraft({ base: node.key, value: event.currentTarget.value })}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        }
      }}
    />
  );
}

type InlineStep = Extract<WorkflowStep, { kind: 'inline' }>;

const ADVANCED = ['notifications', 'reliability'] as const;
const ADVANCED_PATH = { notifications: 'notifications', reliability: 'policy' } as const;

function InlineAdvanced({
  form,
  path,
  node,
  providers,
}: {
  form: WorkflowForm;
  path: string;
  node: InlineStep;
  providers: readonly ProviderDto[];
}) {
  const groups = useGroupsById();
  const { notifications = [], policy = {}, groupId } = node.job;
  const group = groupId ? groups.get(groupId) : undefined;
  const invalid = ADVANCED.filter((panel) =>
    Object.entries(form.errors).some(
      ([at, message]) => message && at.startsWith(`${path}.job.${ADVANCED_PATH[panel]}`),
    ),
  );
  const [open, setOpen] = useLatchedOpen(invalid, form);

  return (
    <Accordion multiple variant="separated" order={3} value={open} onChange={setOpen}>
      <Accordion.Item value="notifications">
        <Accordion.Control>
          <Text weight={600}>Notifications</Text>
          <Text size="sm" color="dimmed">
            {notificationsSummary(notifications.length, group)}
          </Text>
        </Accordion.Control>
        <Accordion.Panel>
          <NotificationRulesEditor
            rules={notifications}
            providers={providers}
            errors={form.errors}
            path={`${path}.job.notifications`}
            onChange={(rules) => form.setFieldValue(`${path}.job.notifications`, rules)}
          />
        </Accordion.Panel>
      </Accordion.Item>
      <Accordion.Item value="reliability">
        <Accordion.Control>
          <Text weight={600}>Reliability</Text>
          <Text size="sm" color="dimmed">
            {reliabilitySummary(policy, 0, group?.name)}
          </Text>
        </Accordion.Control>
        <Accordion.Panel>
          <PolicyFields
            narrow
            policy={policy}
            inherited={group?.defaultPolicy}
            inheritedFrom={group ? `the ${group.name} group` : undefined}
            errors={form.errors}
            path={`${path}.job.policy`}
            onChange={(next) => form.setFieldValue(`${path}.job.policy`, next)}
          />
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  );
}

function StepPanel({
  form,
  editor,
  index,
  node,
  providers,
  jobs,
  workflows,
  onNavigate,
  onRenamed,
}: Omit<InspectorProps, 'selection'> & { index: number; node: WorkflowStep }) {
  const path = `nodes.${index}`;
  const replace = (next: WorkflowStep) => form.setFieldValue(path, next);
  const keep = node.label ? { label: node.label } : {};
  const setKind = (kind: string) => {
    if (kind === 'approval' || kind === 'job' || kind === 'inline' || kind === 'workflow') {
      replace({ ...blankStep(kind, node.key, jobs[0]?.value), ...keep });
    }
  };
  const incoming = editor.graph.edges.flatMap((edge, i) =>
    edge.to === node.key ? [{ edge, i }] : [],
  );
  const outgoing = editor.graph.edges.flatMap((edge, i) =>
    edge.from === node.key ? [{ edge, i }] : [],
  );
  const close = () => onNavigate(null);

  return (
    <Stack spacing="md">
      <PanelHeader
        title={<span className="ct-mono">{node.key}</span>}
        subtitle={KIND_LABEL[node.kind]}
        onClose={close}
      >
        <Tooltip label="Delete step (Del)" withinPortal>
          <ActionIcon
            color="red"
            variant="subtle"
            aria-label={`Delete step ${node.key}`}
            onClick={() => {
              editor.removeStep(node.key);
              close();
            }}
          >
            <IconTrash size={18} />
          </ActionIcon>
        </Tooltip>
      </PanelHeader>
      <StepKeyInput
        key={node.key}
        form={form}
        editor={editor}
        index={index}
        node={node}
        onRenamed={onRenamed}
      />
      <TextInput label="Label" {...form.getInputProps(`${path}.label`)} />
      <Stack spacing={4}>
        <Text size="sm" weight={500} id="workflow-step-kind">
          Kind
        </Text>
        <SegmentedControl
          aria-labelledby="workflow-step-kind"
          fullWidth
          disabled={form.values.fromJob?.step === node.key}
          value={node.kind}
          onChange={setKind}
          data={[
            { value: 'inline', label: 'Inline' },
            { value: 'job', label: 'Job' },
            { value: 'approval', label: 'Approval' },
            { value: 'workflow', label: 'Workflow' },
          ]}
        />
      </Stack>
      {node.kind === 'job' && (
        <>
          <Select label="Job" searchable data={jobs} {...form.getInputProps(`${path}.jobId`)} />
          <Switch
            label="Also run on its own trigger"
            description="Off: only this workflow starts the job, and its own schedule or event trigger waits until you remove the step."
            checked={node.ownTrigger !== 'hold'}
            onChange={(event) =>
              replace({ ...node, ownTrigger: event.currentTarget.checked ? 'keep' : 'hold' })
            }
          />
        </>
      )}
      {node.kind === 'workflow' && (
        <Select
          label="Workflow"
          description="Starts it and waits until it finishes. Its own start trigger keeps working."
          searchable
          nothingFound="No other workflow"
          data={workflows}
          {...form.getInputProps(`${path}.workflowId`)}
        />
      )}
      {node.kind === 'approval' && (
        <NumberInput
          label="Timeout (minutes)"
          description="Fail the gate when nobody approves in time. Empty waits forever."
          min={1}
          value={node.timeoutMs === undefined ? undefined : node.timeoutMs / 60_000}
          onChange={(minutes) =>
            replace(
              minutes === undefined
                ? { key: node.key, kind: 'approval', ...keep }
                : { ...node, timeoutMs: minutes * 60_000 },
            )
          }
        />
      )}
      {node.kind === 'inline' && (
        <>
          <ConnectedProviderPicker
            kind="target"
            providers={providers.target}
            value={node.job.target}
            configIssues={configIssuesFor(form.errors, `${path}.job.target`)}
            connectionError={fieldError(form.errors, `${path}.job.target.connection.key`)}
            endpointError={fieldError(form.errors, `${path}.job.target.connection.endpoint`)}
            onChange={(target) => form.setFieldValue(`${path}.job.target`, target)}
          />
          <ProviderConfigForm
            label="Payload"
            providers={providers.input}
            type={node.job.input?.type ?? 'static'}
            config={node.job.input?.config ?? { format: 'none' }}
            configIssues={configIssuesFor(form.errors, `${path}.job.input`)}
            onTypeChange={(type) => form.setFieldValue(`${path}.job.input`, { type, config: {} })}
            onConfigChange={(config) => form.setFieldValue(`${path}.job.input.config`, config)}
          />
          <InlineAdvanced form={form} path={path} node={node} providers={providers.notifier} />
        </>
      )}
      <Stack spacing={6} align="flex-start" className="ct-subpanel" p="sm">
        <Text size="sm" weight={600}>
          Connections
        </Text>
        {incoming.length === 0 ? (
          <Text size="sm" color="dimmed">
            Starts when the workflow starts.
          </Text>
        ) : (
          incoming.map(({ edge, i }) => (
            <Anchor
              key={i}
              component="button"
              type="button"
              size="sm"
              onClick={() => onNavigate({ type: 'edge', index: i })}
            >
              Runs after {edge.from} {EDGE_STYLE[edge.on].verb}
            </Anchor>
          ))
        )}
        {outgoing.map(({ edge, i }) => (
          <Anchor
            key={i}
            component="button"
            type="button"
            size="sm"
            onClick={() => onNavigate({ type: 'edge', index: i })}
          >
            Starts {edge.to} {EDGE_STYLE[edge.on].label}
          </Anchor>
        ))}
        <Group>
          <AddStepMenu
            label={`Add a step after ${node.key}`}
            onPick={(kind) =>
              onNavigate({ type: 'node', key: editor.addStep(kind, { after: node.key }) })
            }
            target={
              <Button size="xs" variant="default" leftIcon={<IconPlus size={14} />}>
                Add a step after
              </Button>
            }
          />
        </Group>
      </Stack>
    </Stack>
  );
}

function EdgePanel({
  form,
  editor,
  index,
  onNavigate,
}: Pick<InspectorProps, 'form' | 'editor' | 'onNavigate'> & { index: number }) {
  const { graph } = editor;
  const edge = graph.edges[index];
  if (edge === undefined) {
    return null;
  }
  const keys = graph.nodes.map((node) => node.key);
  const close = () => onNavigate(null);

  return (
    <Stack spacing="md">
      <PanelHeader
        title={
          <span className="ct-mono">
            {edge.from} → {edge.to}
          </span>
        }
        subtitle={`${edge.to} runs after ${edge.from} ${EDGE_STYLE[edge.on].verb}`}
        onClose={close}
      >
        <Tooltip label="Delete edge (Del)" withinPortal>
          <ActionIcon
            color="red"
            variant="subtle"
            aria-label={`Delete the edge from ${edge.from} to ${edge.to}`}
            onClick={() => {
              editor.removeEdge(index);
              close();
            }}
          >
            <IconTrash size={18} />
          </ActionIcon>
        </Tooltip>
      </PanelHeader>
      <Select
        label="Run this step"
        data={keys.map((key) => ({
          value: key,
          label: key,
          disabled: key !== edge.to && !canConnect(graph, edge.from, key, index),
        }))}
        value={edge.to}
        error={fieldError(form.errors, `edges.${index}.to`)}
        onChange={(to) => {
          if (to !== null) {
            editor.updateEdge(index, edge.from, to);
          }
        }}
      />
      <Select
        label="After this step"
        data={keys.map((key) => ({
          value: key,
          label: key,
          disabled: key !== edge.from && !canConnect(graph, key, edge.to, index),
        }))}
        value={edge.from}
        error={fieldError(form.errors, `edges.${index}.from`)}
        onChange={(from) => {
          if (from !== null) {
            editor.updateEdge(index, from, edge.to);
          }
        }}
      />
      <Stack spacing={4}>
        <Text size="sm" weight={500} id="workflow-edge-outcome">
          When it
        </Text>
        <SegmentedControl
          aria-labelledby="workflow-edge-outcome"
          fullWidth
          value={edge.on}
          onChange={(on) => {
            const outcome = OUTCOMES.find((option) => option.value === on);
            if (outcome) {
              editor.setEdgeOutcome(index, outcome.value);
            }
          }}
          data={OUTCOMES.map((option): { value: EdgeOutcome; label: string } => ({
            value: option.value,
            label: option.value === 'any' ? 'either way' : option.label,
          }))}
        />
      </Stack>
    </Stack>
  );
}

export function Inspector({
  form,
  editor,
  selection,
  providers,
  jobs,
  workflows,
  onNavigate,
  onRenamed,
}: InspectorProps) {
  if (selection?.type === 'node') {
    const index = editor.graph.nodes.findIndex((node) => node.key === selection.key);
    const node = editor.graph.nodes[index];
    if (node) {
      return (
        <StepPanel
          key={node.key}
          form={form}
          editor={editor}
          index={index}
          node={node}
          providers={providers}
          jobs={jobs}
          workflows={workflows}
          onNavigate={onNavigate}
          onRenamed={onRenamed}
        />
      );
    }
  }
  if (selection?.type === 'edge') {
    return (
      <EdgePanel form={form} editor={editor} index={selection.index} onNavigate={onNavigate} />
    );
  }

  return <WorkflowSettings form={form} providers={providers} />;
}
