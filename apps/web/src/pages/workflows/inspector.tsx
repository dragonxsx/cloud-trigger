import {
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
import { ProviderConfigForm } from '../../components/ProviderConfigForm';
import { AddStepMenu } from '../../components/workflow-canvas/AddStepMenu';
import { EDGE_STYLE } from '../../components/workflow-canvas/edges';
import { KIND_LABEL } from '../../components/workflow-canvas/StepNode';
import type { CanvasSelection } from '../../components/workflow-canvas/types';
import type { ProviderDto } from '../../lib/api';
import { DEFAULT_SETTINGS_PLACEHOLDER } from '../../lib/environments';
import { configIssuesFor, fieldError } from '../../lib/errors';
import {
  type EdgeOutcome,
  type WorkflowStep,
  blankStep,
  canConnect,
} from '../../lib/workflow-edit';
import type { WorkflowEditor } from './use-workflow-editor';
import { OUTCOMES, type WorkflowForm, keyIssue } from './workflow-values';

export const STEP_KEY_INPUT_ID = 'workflow-step-key';

export interface InspectorProviders {
  readonly input: ProviderDto[];
  readonly target: ProviderDto[];
  readonly schedule: ProviderDto[];
}

interface InspectorProps {
  readonly form: WorkflowForm;
  readonly editor: WorkflowEditor;
  readonly selection: CanvasSelection;
  readonly providers: InspectorProviders;
  readonly jobs: { value: string; label: string }[];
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
        description="Used by inline steps that don't set their own environment."
        placeholder={DEFAULT_SETTINGS_PLACEHOLDER}
        value={values.environment}
        onChange={(environment) => form.setFieldValue('environment', environment)}
        error={fieldError(form.errors, 'environment')}
      />
      <Switch label="Enabled" {...form.getInputProps('enabled', { type: 'checkbox' })} />
      <Stack spacing="xs">
        <Switch
          label="Run on a schedule"
          description="Workflows can always be started by hand or through the API."
          checked={values.schedule !== null}
          onChange={(event) =>
            form.setFieldValue(
              'schedule',
              event.currentTarget.checked
                ? { type: 'cron', config: { expression: '0 9 * * 1-5' }, jitterMs: 0 }
                : null,
            )
          }
        />
        {values.schedule && (
          <ProviderConfigForm
            label="Trigger"
            providers={providers.schedule}
            type={values.schedule.type}
            config={values.schedule.config}
            configIssues={configIssuesFor(form.errors, 'schedule')}
            onTypeChange={(type) =>
              form.setFieldValue('schedule', { type, config: {}, jitterMs: 0 })
            }
            onConfigChange={(config) => form.setFieldValue('schedule.config', config)}
          />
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
      description="Edges follow when you rename"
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

function StepPanel({
  form,
  editor,
  index,
  node,
  providers,
  jobs,
  onNavigate,
  onRenamed,
}: Omit<InspectorProps, 'selection'> & { index: number; node: WorkflowStep }) {
  const path = `nodes.${index}`;
  const replace = (next: WorkflowStep) => form.setFieldValue(path, next);
  const keep = node.label ? { label: node.label } : {};
  const setKind = (kind: string) => {
    if (kind === 'approval' || kind === 'job' || kind === 'inline') {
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
          value={node.kind}
          onChange={setKind}
          data={[
            { value: 'inline', label: 'Inline job' },
            { value: 'job', label: 'Existing job' },
            { value: 'approval', label: 'Approval' },
          ]}
        />
      </Stack>
      {node.kind === 'job' && (
        <Select label="Job" searchable data={jobs} {...form.getInputProps(`${path}.jobId`)} />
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
