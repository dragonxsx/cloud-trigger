import type { KeyboardEvent } from 'react';

const ACTIVATION_KEYS = new Set(['Enter', ' ']);

const activated = (event: KeyboardEvent, className: string): string | undefined => {
  const target = event.target;
  if (!ACTIVATION_KEYS.has(event.key) || !(target instanceof Element)) {
    return undefined;
  }

  return target.classList.contains(className)
    ? (target.getAttribute('data-id') ?? undefined)
    : undefined;
};

export const activatedNodeKey = (event: KeyboardEvent): string | undefined =>
  activated(event, 'react-flow__node');

export const activatedEdgeId = (event: KeyboardEvent): string | undefined =>
  activated(event, 'react-flow__edge');
