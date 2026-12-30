import { stringify } from 'safe-stable-stringify';

import { REDACTED } from '../providers/redact.js';
import { isRecord } from '../shared/guards.js';
import { clipText } from '../shared/text.js';
import type { AuditChange } from './audit.js';

export const MAX_AUDIT_CHANGES = 200;
export const MAX_AUDIT_VALUE_LENGTH = 2_000;
export const MAX_AUDIT_PATH_LENGTH = 500;

export interface AuditDiff {
  readonly changes: AuditChange[];
  readonly changesTruncated: boolean;
}

type IsSecret = (value: unknown) => boolean;
type ItemKey = (item: Record<string, unknown>) => unknown;

const ITEM_KEYS: readonly ItemKey[] = [
  (item) => item['key'],
  (item) => item['environment'],
  (item) =>
    typeof item['from'] === 'string' && typeof item['to'] === 'string'
      ? `${item['from']}->${item['to']}`
      : undefined,
];

const byKey = (items: readonly unknown[], keyOf: ItemKey): Record<string, unknown> | undefined => {
  const entries = new Map<string, unknown>();
  for (const item of items) {
    const key = isRecord(item) ? keyOf(item) : undefined;
    if (typeof key !== 'string' || entries.has(key)) {
      return undefined;
    }
    entries.set(key, item);
  }

  return Object.fromEntries(entries);
};

const byIndex = (items: readonly unknown[]): Record<string, unknown> =>
  Object.fromEntries(items.map((item, index) => [String(index), item]));

type Members = readonly [Record<string, unknown>, Record<string, unknown>];

const arrayMembers = (
  before: readonly unknown[],
  after: readonly unknown[],
): Members | undefined => {
  if (![...before, ...after].every(isRecord)) {
    return undefined;
  }
  for (const keyOf of ITEM_KEYS) {
    const keyedBefore = byKey(before, keyOf);
    const keyedAfter = byKey(after, keyOf);
    if (keyedBefore && keyedAfter) {
      return [keyedBefore, keyedAfter];
    }
  }

  return [byIndex(before), byIndex(after)];
};

const membersOf = (before: unknown, after: unknown): Members | undefined => {
  if (Array.isArray(before ?? []) && Array.isArray(after ?? [])) {
    const present = before !== null && after !== null && (before ?? after) !== undefined;
    const left: unknown[] = Array.isArray(before) ? before : [];
    const right: unknown[] = Array.isArray(after) ? after : [];

    return present && left.length + right.length > 0 ? arrayMembers(left, right) : undefined;
  }
  if (isRecord(before) && isRecord(after)) {
    return [before, after];
  }
  if (before === undefined && isRecord(after)) {
    return [{}, after];
  }

  return after === undefined && isRecord(before) ? [before, {}] : undefined;
};

const mask = (value: unknown, isSecret: IsSecret): unknown => {
  if (isSecret(value)) {
    return REDACTED;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => mask(item, isSecret));
  }

  return isRecord(value)
    ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mask(item, isSecret)]))
    : value;
};

const toPlain = (value: unknown): unknown => {
  const plain: unknown = value === undefined ? undefined : JSON.parse(JSON.stringify(value));

  return plain;
};

const clip = (value: unknown): { readonly value: unknown; readonly clipped: boolean } => {
  const text = typeof value === 'string' ? value : (stringify(value) ?? '');

  return text.length <= MAX_AUDIT_VALUE_LENGTH
    ? { value, clipped: false }
    : { value: clipText(text, MAX_AUDIT_VALUE_LENGTH), clipped: true };
};

export function auditChanges(
  before: unknown,
  after: unknown,
  isSecret: IsSecret = () => false,
): AuditDiff {
  const changes: AuditChange[] = [];
  let changesTruncated = false;

  const side = (value: unknown): unknown => {
    const { value: kept, clipped } = clip(mask(value, isSecret));
    changesTruncated ||= clipped;

    return kept;
  };

  const compare = (path: readonly string[], left: unknown, right: unknown): void => {
    const members = membersOf(left, right);
    if (members) {
      const [from, to] = members;
      for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
        compare([...path, key], from[key], to[key]);
      }

      return;
    }
    if (stringify(left) === stringify(right)) {
      return;
    }
    if (changes.length === MAX_AUDIT_CHANGES) {
      changesTruncated = true;

      return;
    }
    const fullPath = path.join('.');
    changesTruncated ||= fullPath.length > MAX_AUDIT_PATH_LENGTH;
    changes.push({
      path: clipText(fullPath, MAX_AUDIT_PATH_LENGTH),
      ...(left !== undefined && { before: side(left) }),
      ...(right !== undefined && { after: side(right) }),
    });
  };
  compare([], toPlain(before), toPlain(after));

  return { changes, changesTruncated };
}
