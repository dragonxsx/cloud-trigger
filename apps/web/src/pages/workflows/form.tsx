import { Box } from '@mantine/core';
import { useList } from '@refinedev/core';
import { useEffect, useMemo, useRef } from 'react';

import { useCanvasSelection } from '../../components/workflow-canvas/use-canvas-selection';
import { WorkflowCanvas } from '../../components/workflow-canvas/WorkflowCanvas';
import type { JobDto } from '../../lib/api';
import { focusFirstInvalidField } from '../../lib/errors';
import { useProviders } from '../../lib/providers';
import { Inspector } from './inspector';
import { useWorkflowEditor } from './use-workflow-editor';
import { TIME_TRIGGERS, type WorkflowForm } from './workflow-values';

const EDITOR_HEIGHT = 'max(520px, calc(100vh - 250px))';

export function WorkflowFormFields({
  form,
  invalidAttempt,
  onSave,
}: {
  form: WorkflowForm;
  invalidAttempt: number;
  onSave?: () => void;
}) {
  const providers = useProviders();
  const jobs = useList<JobDto>({
    resource: 'jobs',
    pagination: { mode: 'off' },
    queryOptions: { staleTime: 30_000 },
  });
  const byKind = useMemo(() => {
    const all = providers.data ?? [];

    return {
      input: all.filter((p) => p.kind === 'input'),
      target: all.filter((p) => p.kind === 'target'),
      schedule: all.filter((p) => p.kind === 'trigger' && TIME_TRIGGERS.has(p.type)),
    };
  }, [providers.data]);
  const jobOptions = jobs.result.data
    .filter((job) => job.workflowId === null)
    .map((job) => ({ value: job.id, label: job.name }));
  const editor = useWorkflowEditor(form, jobOptions[0]?.value);
  const { graph } = editor;
  const [selection, setSelection] = useCanvasSelection(graph);

  const firstError = Object.entries(form.errors).find(
    ([, message]) => message !== undefined && message !== null && message !== false,
  )?.[0];
  const revealed = useRef(invalidAttempt);
  useEffect(() => {
    if (revealed.current === invalidAttempt) {
      return;
    }
    revealed.current = invalidAttempt;
    if (firstError === undefined || firstError === 'edges') {
      focusFirstInvalidField();

      return;
    }
    const [list, rawIndex] = firstError.split('.');
    const index = Number(rawIndex);
    const node = list === 'nodes' ? graph.nodes[index] : undefined;
    if (node) {
      setSelection({ type: 'node', key: node.key });
    } else if (list === 'edges' && graph.edges[index]) {
      setSelection({ type: 'edge', index });
    } else {
      setSelection(null);
    }
    focusFirstInvalidField();
  }, [invalidAttempt, firstError, graph, setSelection]);

  return (
    <Box
      sx={(theme) => ({
        display: 'grid',
        gap: theme.spacing.md,
        gridTemplateColumns: 'minmax(0, 1fr) 400px',
        alignItems: 'start',
        [theme.fn.smallerThan('md')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
      })}
    >
      <WorkflowCanvas
        graph={graph}
        errors={form.errors}
        selection={selection}
        editor={editor}
        height={EDITOR_HEIGHT}
        onSelect={setSelection}
        onSave={onSave}
        fitKey={form.values.version}
      />
      <Box
        component="aside"
        aria-label="Inspector"
        data-workflow-inspector
        className="ct-panel"
        p="lg"
        sx={(theme) => ({
          maxHeight: EDITOR_HEIGHT,
          overflowY: 'auto',
          [theme.fn.smallerThan('md')]: { maxHeight: 'none' },
        })}
      >
        <Inspector
          form={form}
          editor={editor}
          selection={selection}
          providers={byKind}
          jobs={jobOptions}
          onSelect={setSelection}
        />
      </Box>
    </Box>
  );
}
