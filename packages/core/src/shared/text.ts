import { stringify } from 'safe-stable-stringify';

import { isRecord } from './guards.js';

export const stableJson = (value: unknown): string => stringify(value) ?? '';

export const clipText = (text: string, maxLength: number): string =>
  text.length <= maxLength ? text : `${text.slice(0, maxLength - 1).toWellFormed()}…`;

const storableText = (text: string): string => text.replaceAll('\u0000', '\uFFFD').toWellFormed();

export const storableJson = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return storableText(value);
  }
  if (Array.isArray(value)) {
    return value.map(storableJson);
  }

  return isRecord(value) && !(value instanceof Date)
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [storableText(key), storableJson(item)]),
      )
    : value;
};
