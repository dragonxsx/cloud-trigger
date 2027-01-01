import { REDACTED, isRecord } from '@cloud-trigger/core';

export const holdsKeptSecret = (root: unknown, path: string): boolean =>
  path
    .split('.')
    .reduce<unknown>((value, key) => (isRecord(value) ? value[key] : undefined), root) === REDACTED;
