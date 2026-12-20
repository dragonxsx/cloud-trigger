import { createContext } from 'react';

import type { EdgeOutcome, StepKind } from '../../lib/workflow-edit';

export type CanvasSelection =
  | { readonly type: 'node'; readonly key: string }
  | { readonly type: 'edge'; readonly index: number }
  | null;

export interface StepAnchor {
  readonly after?: string | undefined;
  readonly before?: string | undefined;
}

export interface CanvasEditor {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undo: () => void;
  readonly redo: () => void;
  readonly addStep: (kind: StepKind, anchor?: StepAnchor) => string;
  readonly insertOnEdge: (index: number, kind: StepKind) => string | undefined;
  readonly duplicateStep: (key: string) => string | undefined;
  readonly removeStep: (key: string) => void;
  readonly removeEdge: (index: number) => void;
  readonly connect: (from: string, to: string) => void;
  readonly setEdgeOutcome: (index: number, on: EdgeOutcome) => void;
}

export interface CanvasActions {
  readonly addAfter: (key: string, kind: StepKind) => void;
  readonly insertOnEdge: (index: number, kind: StepKind) => void;
  readonly duplicate: (key: string) => void;
  readonly removeStep: (key: string) => void;
  readonly removeEdge: (index: number) => void;
  readonly selectEdge: (index: number) => void;
}

export const CanvasActionsContext = createContext<CanvasActions | null>(null);
