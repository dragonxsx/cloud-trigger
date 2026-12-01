import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import type { CanvasSelection } from './types';

interface SelectableGraph {
  readonly nodes: readonly { readonly key: string }[];
  readonly edges: readonly unknown[];
}

const fromParams = (params: URLSearchParams): CanvasSelection => {
  const node = params.get('node');
  if (node !== null) {
    return { type: 'node', key: node };
  }
  const edge = Number(params.get('edge') ?? Number.NaN);

  return Number.isInteger(edge) ? { type: 'edge', index: edge } : null;
};

export function useCanvasSelection(
  graph: SelectableGraph,
): readonly [CanvasSelection, (next: CanvasSelection) => void] {
  const [params] = useSearchParams();
  const [wanted, setWanted] = useState<CanvasSelection>(() => fromParams(params));
  const { nodes, edges } = graph;
  const selection = useMemo((): CanvasSelection => {
    if (wanted?.type === 'node') {
      return nodes.some((node) => node.key === wanted.key) ? wanted : null;
    }
    if (wanted?.type === 'edge') {
      return wanted.index >= 0 && wanted.index < edges.length ? wanted : null;
    }

    return null;
  }, [wanted, nodes, edges.length]);

  return [selection, setWanted] as const;
}
