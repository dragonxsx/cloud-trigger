import { isRecord } from '@cloud-trigger/core';
import { deepEquals } from '@rjsf/utils';
import { useLayoutEffect, useRef, useState } from 'react';
import { z } from 'zod';

const Ids = z.array(z.string());
const DISCRIMINATORS = ['type', 'format', 'connection'] as const;
const DEPENDENT = new Set(['config', 'connection']);

const childOf = (value: unknown, key: string): unknown => {
  if (Array.isArray(value)) {
    const items: readonly unknown[] = value;

    return items[Number(key)];
  }

  return isRecord(value) ? value[key] : undefined;
};

const discriminatorChanged = (previous: unknown, next: unknown): boolean =>
  DISCRIMINATORS.some((key) => !deepEquals(childOf(previous, key), childOf(next, key)));

function isStale(path: string, previous: unknown, next: unknown): boolean {
  let before = previous;
  let after = next;
  let dependent = false;
  for (const segment of path.split('.')) {
    dependent ||= DEPENDENT.has(segment);
    if (dependent && discriminatorChanged(before, after)) {
      return true;
    }
    before = childOf(before, segment);
    after = childOf(after, segment);
  }

  return !deepEquals(before, after);
}

export const staleErrorPaths = (
  errors: Readonly<Record<string, unknown>>,
  previous: unknown,
  next: unknown,
): string[] =>
  previous === next ? [] : Object.keys(errors).filter((path) => isStale(path, previous, next));

interface ErrorForm {
  readonly values: unknown;
  readonly errors: Readonly<Record<string, unknown>>;
  readonly clearFieldError: (path: unknown) => void;
}

export function useClearStaleErrors({ values, errors, clearFieldError }: ErrorForm): void {
  const previous = useRef(values);
  useLayoutEffect(() => {
    const stale = staleErrorPaths(errors, previous.current, values);
    previous.current = values;
    for (const path of stale) {
      clearFieldError(path);
    }
  }, [values, errors, clearFieldError]);
}

export interface FormReport {
  readonly values: unknown;
  readonly errors: Readonly<Record<string, unknown>>;
}

export function useLatchedOpen(
  invalid: readonly string[],
  { values, errors }: FormReport,
  initial: readonly string[] = [],
) {
  const [open, setOpen] = useState<string[]>([...initial]);
  const seen = useRef<FormReport | null>(null);
  const invalidIds = JSON.stringify(invalid);
  useLayoutEffect(() => {
    const last = seen.current;
    const reported = last === null || (last.values === values && last.errors !== errors);
    seen.current = { values, errors };
    if (reported) {
      const ids = Ids.parse(JSON.parse(invalidIds));
      setOpen((current) => {
        const added = ids.filter((id) => !current.includes(id));

        return added.length === 0 ? current : [...current, ...added];
      });
    }
  }, [values, errors, invalidIds]);

  return [open, setOpen] as const;
}
