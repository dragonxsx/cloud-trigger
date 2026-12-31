import { Alert, Menu, Text, useMantineColorScheme } from '@mantine/core';
import type { FormErrors } from '@mantine/form';
import { useHotkeys, useWindowEvent } from '@mantine/hooks';
import {
  IconCopy,
  IconEdit,
  IconFocusCentered,
  IconLayoutDistributeVertical,
  IconTrash,
} from '@tabler/icons-react';

import '@xyflow/react/dist/style.css';
import {
  Background,
  type Connection,
  Controls,
  type Dimensions,
  type EdgeChangeset,
  type FinalConnectionState,
  MiniMap,
  type NodeChangeset,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  type XYPosition,
  useNodesInitialized,
  useReactFlow,
} from '@xyflow/react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { edgeId, layoutGraph } from '../../lib/graph-layout';
import { isInsideControl } from '../../lib/reveal';
import {
  type EdgeOutcome,
  type EditableGraph,
  type StepKind,
  canConnect,
  issueCounts,
} from '../../lib/workflow-edit';
import { activatedEdgeId, activatedNodeKey } from './activation';
import { StepKindItems } from './AddStepMenu';
import { type CanvasIssue, CanvasToolbar, type ToolbarPopover } from './CanvasToolbar';
import { EDGE_STYLE, EDGE_TYPES, EdgeLegend, type FlowEdge, flowEdgeStyle } from './edges';
import { NODE_TYPES, type StepFlowNode, stepAriaLabel } from './StepNode';
import { graphSummary } from './summary';
import {
  type CanvasActions,
  CanvasActionsContext,
  type CanvasEditor,
  type CanvasSelection,
} from './types';

const FIT = { padding: 40, minZoom: 0.4, maxZoom: 1.1, duration: 250 };
const GRAPH_ISSUE = 'edges';
const MINIMAP_AFTER = 8;
const OUTCOME_ITEMS: readonly { on: EdgeOutcome; label: string }[] = [
  { on: 'succeeded', label: 'Run on success' },
  { on: 'failed', label: 'Run on failure' },
  { on: 'any', label: 'Run either way' },
];

type CanvasMenu =
  | { readonly kind: 'pane'; readonly at: XYPosition; readonly flow: XYPosition }
  | { readonly kind: 'node'; readonly at: XYPosition; readonly key: string }
  | { readonly kind: 'edge'; readonly at: XYPosition; readonly index: number }
  | {
      readonly kind: 'drop';
      readonly at: XYPosition;
      readonly flow: XYPosition;
      readonly from: string;
      readonly direction: 'after' | 'before';
    };

interface Props {
  readonly graph: EditableGraph;
  readonly errors: FormErrors;
  readonly selection: CanvasSelection;
  readonly editor: CanvasEditor;
  readonly height: string;
  readonly onSelect: (selection: CanvasSelection) => void;
  readonly onReveal: () => void;
  readonly onSave?: (() => void) | undefined;
  readonly fitKey?: string | number | undefined;
}

const clientPoint = (event: MouseEvent | TouchEvent | { clientX: number; clientY: number }) => {
  if ('changedTouches' in event) {
    const touch = event.changedTouches[0];

    return { x: touch?.clientX ?? 0, y: touch?.clientY ?? 0 };
  }

  return { x: event.clientX, y: event.clientY };
};

function issueList(graph: EditableGraph, errors: FormErrors): CanvasIssue[] {
  return Object.entries(errors).flatMap(([path, message]): CanvasIssue[] => {
    if (typeof message !== 'string' || message === '') {
      return [];
    }
    const [list, rawIndex] = path.split('.');
    const index = Number(rawIndex);
    const node = list === 'nodes' ? graph.nodes[index] : undefined;
    const edge = list === 'edges' ? graph.edges[index] : undefined;
    if (node) {
      return [
        {
          id: path,
          where: `Step ${node.key}`,
          message,
          selection: { type: 'node', key: node.key },
        },
      ];
    }
    if (edge) {
      return [
        {
          id: path,
          where: `Edge ${edge.from} → ${edge.to}`,
          message,
          selection: { type: 'edge', index },
        },
      ];
    }

    return [
      {
        id: path,
        where: path === GRAPH_ISSUE ? 'Graph' : 'Workflow settings',
        message,
        selection: null,
      },
    ];
  });
}

function CanvasInner({
  graph,
  errors,
  selection,
  editor,
  height,
  onSelect,
  onReveal,
  onSave,
  fitKey,
}: Props) {
  const { colorScheme } = useMantineColorScheme();
  const flow = useReactFlow<StepFlowNode, FlowEdge>();
  const containerRef = useRef<HTMLDivElement>(null);
  const [offsets, setOffsets] = useState<ReadonlyMap<string, XYPosition>>(new Map());
  const [measured, setMeasured] = useState<ReadonlyMap<string, Dimensions>>(new Map());
  const [menu, setMenu] = useState<CanvasMenu | null>(null);
  const [openPopover, setOpenPopover] = useState<ToolbarPopover>(null);
  const initialized = useNodesInitialized();
  const fittedFor = useRef<string | number | undefined>(undefined);
  useEffect(() => {
    if (initialized && fittedFor.current !== fitKey) {
      fittedFor.current = fitKey;
      window.requestAnimationFrame(() => void flow.fitView({ ...FIT, duration: 0 }));
    }
  }, [initialized, fitKey, flow]);
  const selectionRef = useRef(selection);
  useEffect(() => {
    selectionRef.current = selection;
  }, [selection]);

  const select = (next: CanvasSelection) => {
    selectionRef.current = next;
    onSelect(next);
  };
  const open = (next: CanvasSelection) => {
    select(next);
    onReveal();
  };
  const revealFromClick = (event: ReactMouseEvent) => {
    if (event.target instanceof Element && !isInsideControl(event.target)) {
      onReveal();
    }
  };
  const revealFromKeyboard = (event: ReactKeyboardEvent) => {
    if (activatedNodeKey(event) !== undefined || activatedEdgeId(event) !== undefined) {
      event.preventDefault();
      onReveal();
    }
  };
  const fit = () => {
    window.requestAnimationFrame(() => void flow.fitView(FIT));
  };
  const place = (key: string, at: XYPosition | undefined) => {
    if (at !== undefined) {
      setOffsets((current) => new Map(current).set(key, at));
    }
  };
  const addStep = (
    kind: StepKind,
    anchor: { after?: string; before?: string } = {},
    at?: XYPosition,
  ) => {
    const key = editor.addStep(kind, anchor);
    place(key, at);
    open({ type: 'node', key });
  };
  const removeSelection = () => {
    const current = selectionRef.current;
    if (current?.type === 'node') {
      editor.removeStep(current.key);
    } else if (current?.type === 'edge') {
      editor.removeEdge(current.index);
    }
    select(null);
  };
  const duplicateSelection = () => {
    const current = selectionRef.current;
    if (current?.type === 'node') {
      const key = editor.duplicateStep(current.key);
      if (key !== undefined) {
        open({ type: 'node', key });
      }
    }
  };
  const deleteFromCanvas = () => {
    if (document.activeElement?.closest('[data-workflow-inspector]') === null) {
      removeSelection();
    }
  };
  const tidy = () => {
    setOffsets(new Map());
    fit();
  };

  const issues = useMemo(() => issueList(graph, errors), [graph, errors]);
  const visiblePopover = openPopover === 'issues' && issues.length === 0 ? null : openPopover;
  const closePopoverOnEscape = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === 'Escape' && visiblePopover !== null) {
        event.stopPropagation();
        setOpenPopover(null);
      }
    },
    [visiblePopover],
  );
  useWindowEvent('keydown', closePopoverOnEscape, true);
  useHotkeys([
    ['mod+Z', () => editor.undo()],
    ['mod+shift+Z', () => editor.redo()],
    ['mod+Y', () => editor.redo()],
    ['mod+D', duplicateSelection],
    ['shift+1', fit],
    [
      'shift+slash',
      () => setOpenPopover((current) => (current === 'shortcuts' ? null : 'shortcuts')),
    ],
    ['Escape', () => select(null), { preventDefault: false }],
    ['Delete', deleteFromCanvas],
    ['Backspace', deleteFromCanvas],
  ]);
  const saveRef = useRef(onSave);
  useEffect(() => {
    saveRef.current = onSave;
  }, [onSave]);
  const saveAfterPendingEdits = () => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      active.blur();
    }
    window.setTimeout(() => saveRef.current?.(), 0);
  };
  useHotkeys([['mod+S', saveAfterPendingEdits]], []);

  const actions: CanvasActions = {
    addAfter: (key, kind) => addStep(kind, { after: key }),
    insertOnEdge: (index, kind) => {
      const key = editor.insertOnEdge(index, kind);
      if (key !== undefined) {
        open({ type: 'node', key });
      }
    },
    duplicate: (key) => {
      const copy = editor.duplicateStep(key);
      if (copy !== undefined) {
        open({ type: 'node', key: copy });
      }
    },
    removeStep: (key) => {
      editor.removeStep(key);
      select(null);
    },
    removeEdge: (index) => {
      editor.removeEdge(index);
      select(null);
    },
    selectEdge: (index) => open({ type: 'edge', index }),
  };

  const layout = useMemo(() => layoutGraph(graph.nodes, graph.edges), [graph.nodes, graph.edges]);
  const nodeIssues = useMemo(() => issueCounts(errors, 'nodes'), [errors]);
  const edgeIssues = useMemo(() => issueCounts(errors, 'edges'), [errors]);
  const edgeIndexById = new Map(graph.edges.map((edge, index) => [edgeId(edge, index), index]));

  const nodes: StepFlowNode[] = graph.nodes.map((node, index) => {
    const size = measured.get(node.key);
    const issuesHere = nodeIssues.get(index) ?? 0;

    return {
      id: node.key,
      type: 'step',
      position: offsets.get(node.key) ?? layout.positions.get(node.key) ?? { x: 0, y: 0 },
      selected: selection?.type === 'node' && selection.key === node.key,
      ariaLabel: stepAriaLabel(node, issuesHere),
      data: {
        node,
        status: undefined,
        issues: issuesHere,
        leaf: !graph.edges.some((edge) => edge.from === node.key),
        highlighted: false,
      },
      ...(size !== undefined && { measured: size }),
    };
  });
  const edges: FlowEdge[] = graph.edges.map((edge, index) => {
    const id = edgeId(edge, index);
    const route = layout.routes.get(id);

    return {
      id,
      type: 'routed',
      source: edge.from,
      target: edge.to,
      selected: selection?.type === 'edge' && selection.index === index,
      ariaLabel: `${edge.to} runs after ${edge.from} ${EDGE_STYLE[edge.on].verb}`,
      data: {
        bends: route?.bends ?? [],
        label: route?.label ?? { x: 0, y: 0 },
        text: EDGE_STYLE[edge.on].label,
        index,
        manual: route === undefined || offsets.has(edge.from) || offsets.has(edge.to),
        invalid: edgeIssues.has(index),
      },
      ...flowEdgeStyle(edge),
    };
  });

  const onNodesChange = (changes: NodeChangeset<StepFlowNode>) => {
    const moved = changes.getByType('position');
    if (moved.length > 0) {
      setOffsets((current) => {
        const next = new Map(current);
        for (const change of moved) {
          if (change.position) {
            next.set(change.id, change.position);
          }
        }

        return next;
      });
    }
    const sized = changes.getByType('dimensions');
    if (sized.length > 0) {
      setMeasured((current) => {
        const next = new Map(current);
        for (const change of sized) {
          if (change.dimensions) {
            next.set(change.id, change.dimensions);
          }
        }

        return next;
      });
    }
    const picked = changes.getByType('select');
    const chosen = picked.find((change) => change.selected);
    const current = selectionRef.current;
    if (chosen) {
      select({ type: 'node', key: chosen.id });
    } else if (current?.type === 'node' && picked.some((change) => change.id === current.key)) {
      select(null);
    }
  };
  const onEdgesChange = (changes: EdgeChangeset<FlowEdge>) => {
    const picked = changes.getByType('select');
    const chosen = picked.find((change) => change.selected);
    const index = chosen ? edgeIndexById.get(chosen.id) : undefined;
    const current = selectionRef.current;
    if (index !== undefined) {
      select({ type: 'edge', index });
    } else if (
      current?.type === 'edge' &&
      picked.some((change) => edgeIndexById.get(change.id) === current.index)
    ) {
      select(null);
    }
  };
  const onConnect = (connection: Connection) =>
    editor.connect(connection.source, connection.target);
  const isValidConnection = (connection: { source: string; target: string }) =>
    canConnect(graph, connection.source, connection.target);
  const relative = (point: XYPosition): XYPosition => {
    const box = containerRef.current?.getBoundingClientRect();

    return { x: point.x - (box?.left ?? 0), y: point.y - (box?.top ?? 0) };
  };
  const onConnectEnd = (event: MouseEvent | TouchEvent, state: FinalConnectionState) => {
    if (state.fromNode === null || state.toNode !== null || state.to === null) {
      return;
    }
    setMenu({
      kind: 'drop',
      at: relative(clientPoint(event)),
      flow: state.to,
      from: state.fromNode.id,
      direction: state.fromHandle?.type === 'target' ? 'before' : 'after',
    });
  };
  const showIssue = (issue: CanvasIssue) => {
    select(issue.selection);
    if (issue.id !== GRAPH_ISSUE) {
      onReveal();
    }
    if (issue.selection?.type === 'node') {
      void flow.fitView({ ...FIT, nodes: [{ id: issue.selection.key }] });
    }
  };

  return (
    <CanvasActionsContext.Provider value={actions}>
      <figure className="ct-panel" style={{ margin: 0 }}>
        <figcaption className="ct-sr-only">{graphSummary(graph.nodes, graph.edges)}</figcaption>
        <div ref={containerRef} className="ct-canvas" style={{ height, position: 'relative' }}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={NODE_TYPES}
            edgeTypes={EDGE_TYPES}
            forceColorMode={colorScheme}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onConnectEnd={onConnectEnd}
            isValidConnection={isValidConnection}
            onKeyDown={revealFromKeyboard}
            onNodeClick={revealFromClick}
            onEdgeClick={revealFromClick}
            onNodeContextMenu={(event, node) => {
              event.preventDefault();
              select({ type: 'node', key: node.id });
              setMenu({ kind: 'node', at: relative(clientPoint(event)), key: node.id });
            }}
            onEdgeContextMenu={(event, edge) => {
              event.preventDefault();
              const index = edgeIndexById.get(edge.id);
              if (index !== undefined) {
                select({ type: 'edge', index });
                setMenu({ kind: 'edge', at: relative(clientPoint(event)), index });
              }
            }}
            onPaneContextMenu={(event) => {
              event.preventDefault();
              const point = clientPoint(event);
              setMenu({
                kind: 'pane',
                at: relative(point),
                flow: flow.screenToFlowPosition(point),
              });
            }}
            elevateEdgesOnSelect={false}
            deleteKeyCode={null}
            multiSelectionKeyCode={null}
            selectionKeyCode={null}
            fitView
            fitViewOptions={{ padding: FIT.padding, minZoom: FIT.minZoom, maxZoom: FIT.maxZoom }}
            minZoom={0.3}
            maxZoom={1.6}
          >
            <Panel position="top-left">
              <CanvasToolbar
                canUndo={editor.canUndo}
                canRedo={editor.canRedo}
                issues={issues}
                openPopover={visiblePopover}
                onPopoverChange={setOpenPopover}
                onAdd={(kind) => addStep(kind)}
                onUndo={editor.undo}
                onRedo={editor.redo}
                onTidy={tidy}
                onFit={fit}
                onIssue={showIssue}
              />
            </Panel>
            {typeof errors['edges'] === 'string' && (
              <Panel position="top-center" style={{ marginTop: 56 }}>
                <Alert color="red" py={6}>
                  {errors['edges']}
                </Alert>
              </Panel>
            )}
            {graph.nodes.length === 1 && graph.edges.length === 0 && (
              <Panel position="bottom-center">
                <Text size="sm" color="dimmed" className="ct-canvas-hint">
                  Click + beside a step to add the next one, or drag from its edge. Right-click for
                  more.
                </Text>
              </Panel>
            )}
            <Background gap={16} size={1} />
            <Controls showInteractive={false} fitViewOptions={FIT} />
            {graph.nodes.length > MINIMAP_AFTER && <MiniMap pannable zoomable />}
          </ReactFlow>
          {menu !== null && (
            <Menu
              opened
              onChange={(opened) => {
                if (!opened) {
                  setMenu(null);
                }
              }}
              withinPortal
              position="bottom-start"
              shadow="md"
              width={260}
            >
              <Menu.Target>
                <div
                  aria-hidden
                  style={{
                    position: 'absolute',
                    left: menu.at.x,
                    top: menu.at.y,
                    width: 1,
                    height: 1,
                  }}
                />
              </Menu.Target>
              <Menu.Dropdown>
                {menu.kind === 'pane' && (
                  <>
                    <Menu.Label>Add a step here</Menu.Label>
                    <StepKindItems onPick={(kind) => addStep(kind, {}, menu.flow)} />
                    <Menu.Divider />
                    <Menu.Item icon={<IconLayoutDistributeVertical size={16} />} onClick={tidy}>
                      Tidy up the layout
                    </Menu.Item>
                    <Menu.Item icon={<IconFocusCentered size={16} />} onClick={fit}>
                      Fit in view
                    </Menu.Item>
                  </>
                )}
                {menu.kind === 'drop' && (
                  <>
                    <Menu.Label>
                      {menu.direction === 'after'
                        ? `Add a step after ${menu.from}`
                        : `Add a step before ${menu.from}`}
                    </Menu.Label>
                    <StepKindItems
                      onPick={(kind) => addStep(kind, { [menu.direction]: menu.from }, menu.flow)}
                    />
                  </>
                )}
                {menu.kind === 'node' && (
                  <>
                    <Menu.Label>Step {menu.key}</Menu.Label>
                    <Menu.Item
                      icon={<IconEdit size={16} />}
                      onClick={() => open({ type: 'node', key: menu.key })}
                    >
                      Edit
                    </Menu.Item>
                    <Menu.Item
                      icon={<IconCopy size={16} />}
                      onClick={() => actions.duplicate(menu.key)}
                    >
                      Duplicate
                    </Menu.Item>
                    <Menu.Divider />
                    <Menu.Label>Add a step after it</Menu.Label>
                    <StepKindItems onPick={(kind) => actions.addAfter(menu.key, kind)} />
                    <Menu.Divider />
                    <Menu.Item
                      color="red"
                      icon={<IconTrash size={16} />}
                      onClick={() => actions.removeStep(menu.key)}
                    >
                      Delete step
                    </Menu.Item>
                  </>
                )}
                {menu.kind === 'edge' && (
                  <>
                    {OUTCOME_ITEMS.map(({ on, label }) => (
                      <Menu.Item
                        key={on}
                        onClick={() => editor.setEdgeOutcome(menu.index, on)}
                        rightSection={graph.edges[menu.index]?.on === on ? '✓' : undefined}
                      >
                        {label}
                      </Menu.Item>
                    ))}
                    <Menu.Divider />
                    <Menu.Label>Insert a step</Menu.Label>
                    <StepKindItems onPick={(kind) => actions.insertOnEdge(menu.index, kind)} />
                    <Menu.Divider />
                    <Menu.Item
                      color="red"
                      icon={<IconTrash size={16} />}
                      onClick={() => actions.removeEdge(menu.index)}
                    >
                      Delete edge
                    </Menu.Item>
                  </>
                )}
              </Menu.Dropdown>
            </Menu>
          )}
        </div>
        <EdgeLegend edges={graph.edges} />
      </figure>
    </CanvasActionsContext.Provider>
  );
}

export function WorkflowCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}
