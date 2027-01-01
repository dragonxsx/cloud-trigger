import { Button, Group, Text } from '@mantine/core';
import { hideNotification, showNotification } from '@mantine/notifications';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { CanvasEditor, StepAnchor } from '../../components/workflow-canvas/types';
import { countOf } from '../../lib/format';
import { record, redo, startHistory, undo } from '../../lib/graph-history';
import {
  type EdgeOutcome,
  type EditableGraph,
  type StepKind,
  addStep,
  bridgeAround,
  connect,
  duplicateStep,
  insertOnEdge,
  removeEdges,
  removeSteps,
  renameStep,
  updateEdge,
} from '../../lib/workflow-edit';
import type { WorkflowForm } from './workflow-values';

const SETTLE_MS = 600;

const sameGraph = (a: EditableGraph, b: EditableGraph) =>
  a.nodes === b.nodes && a.edges === b.edges;

export interface WorkflowEditor extends CanvasEditor {
  readonly graph: EditableGraph;
  readonly renameStep: (from: string, to: string) => void;
  readonly connectWith: (from: string, to: string, on: EdgeOutcome) => void;
  readonly updateEdge: (index: number, from: string, to: string) => void;
}

export function useWorkflowEditor(
  form: WorkflowForm,
  defaultJobId: string | undefined,
): WorkflowEditor {
  const { nodes, edges, version, fromJob } = form.values;
  const graph = useMemo(() => ({ nodes, edges }), [nodes, edges]);
  const [history, setHistory] = useState(() => ({ version, state: startHistory(graph) }));
  const loaded = history.version === version ? history : { version, state: startHistory(graph) };
  if (loaded !== history) {
    setHistory(loaded);
  }
  const current = loaded.state;
  const settled = sameGraph(current.present, graph);

  useEffect(() => {
    if (settled) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setHistory((h) => ({ version: h.version, state: record(h.state, graph, sameGraph) }));
    }, SETTLE_MS);

    return () => window.clearTimeout(timer);
  }, [graph, settled]);

  const pendingRemoval = useRef<{ id: string; graph: EditableGraph } | null>(null);
  useEffect(() => {
    const pending = pendingRemoval.current;
    if (pending !== null && !sameGraph(pending.graph, graph)) {
      hideNotification(pending.id);
      pendingRemoval.current = null;
    }
  }, [graph]);

  const apply = (next: EditableGraph) => form.setValues({ nodes: next.nodes, edges: next.edges });
  const commit = (next: EditableGraph) => {
    setHistory({ version, state: record(record(current, graph, sameGraph), next, sameGraph) });
    apply(next);
  };
  const step = (move: typeof undo) => {
    const pending = record(current, graph, sameGraph);
    const moved = move(pending);
    if (moved !== pending) {
      setHistory({ version, state: moved });
      apply(moved.present);
    }
  };

  const connectWith = (from: string, to: string, on: EdgeOutcome) => {
    const next = connect(graph, from, to, on);
    if (next) {
      commit(next);
    }
  };
  const latest = useRef({ undo: () => {}, connectWith });
  useEffect(() => {
    latest.current = { undo: () => step(undo), connectWith };
  });

  const removeStep = (key: string) => {
    if (key === fromJob?.step) {
      showNotification({
        color: 'orange',
        title: `Kept the step ${key}`,
        message: 'It is the job you are expanding, so the workflow needs it.',
      });

      return;
    }
    const bridge = bridgeAround(graph, key);
    const removed = removeSteps(graph, [key]);
    commit(removed.graph);
    const notificationId = `workflow-step-removed-${key}`;
    if (pendingRemoval.current !== null) {
      hideNotification(pendingRemoval.current.id);
    }
    pendingRemoval.current = { id: notificationId, graph: removed.graph };
    showNotification({
      id: notificationId,
      title: `Removed step ${key}`,
      autoClose: 10_000,
      message: (
        <Group position="apart" noWrap spacing="xs">
          <Text size="sm">
            {removed.removedEdges === 0
              ? 'You can undo this.'
              : `${countOf(removed.removedEdges, 'connected edge')} removed too.`}
          </Text>
          <Group spacing={4} noWrap>
            {bridge && (
              <Button
                size="xs"
                variant="subtle"
                compact
                onClick={() => {
                  latest.current.connectWith(bridge.from, bridge.to, bridge.on);
                  hideNotification(notificationId);
                }}
              >
                Link {bridge.from} → {bridge.to}
              </Button>
            )}
            <Button
              size="xs"
              variant="subtle"
              compact
              onClick={() => {
                latest.current.undo();
                hideNotification(notificationId);
              }}
            >
              Undo
            </Button>
          </Group>
        </Group>
      ),
    });
  };

  return {
    graph,
    canUndo: current.past.length > 0 || !settled,
    canRedo: current.future.length > 0 && settled,
    undo: () => step(undo),
    redo: () => step(redo),
    addStep: (kind: StepKind, anchor: StepAnchor = {}) => {
      const added = addStep(graph, kind, { ...anchor, jobId: defaultJobId });
      commit(added.graph);

      return added.key;
    },
    insertOnEdge: (index: number, kind: StepKind) => {
      const added = insertOnEdge(graph, index, kind, defaultJobId);
      if (added) {
        commit(added.graph);
      }

      return added?.key;
    },
    duplicateStep: (key: string) => {
      const added = duplicateStep(graph, key);
      if (added) {
        commit(added.graph);
      }

      return added?.key;
    },
    removeStep,
    removeEdge: (index: number) => commit(removeEdges(graph, [index])),
    connect: (from: string, to: string) => connectWith(from, to, 'succeeded'),
    connectWith,
    setEdgeOutcome: (index: number, on: EdgeOutcome) => commit(updateEdge(graph, index, { on })),
    updateEdge: (index, from, to) => commit(updateEdge(graph, index, { from, to })),
    renameStep: (from: string, to: string) => commit(renameStep(graph, from, to)),
  };
}
