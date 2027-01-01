import { REDACTED, isRecord } from '@cloud-trigger/core';

export const containsRedacted = (value: unknown): boolean =>
  value === REDACTED ||
  (Array.isArray(value) && value.some(containsRedacted)) ||
  (isRecord(value) && Object.values(value).some(containsRedacted));
