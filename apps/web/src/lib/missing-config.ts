import { type EndpointKind, isRecord } from '@cloud-trigger/core';

import type { JobDto, ProviderDto } from './api';
import type { ConfigIssueDto } from './errors';
import { forConnection } from './provider-schema';

const BARE_SCHEME = /^https?:\/\/$/i;
const REQUIRED = 'Required';
const FULL_URL = 'Enter a full URL, e.g. https://example.com';
const ADD_ONE = 'Add at least one';

const requiredKeys = (schema: Record<string, unknown>): string[] => {
  const required = schema['required'];

  return Array.isArray(required) ? required.filter((key: unknown) => typeof key === 'string') : [];
};

const isEmptyItem = (item: unknown): boolean => item === undefined || item === null || item === '';

function missingValue(schema: unknown, value: unknown): string | undefined {
  const minItems = isRecord(schema) ? schema['minItems'] : undefined;
  if (typeof minItems === 'number' && minItems > 0) {
    const filled = Array.isArray(value) ? value.filter((item) => !isEmptyItem(item)).length : 0;
    if (filled < minItems) {
      return minItems === 1 ? ADD_ONE : `Add at least ${String(minItems)}`;
    }

    return undefined;
  }
  if (value === undefined) {
    return REQUIRED;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  if (BARE_SCHEME.test(value.trim())) {
    return FULL_URL;
  }
  const minLength = isRecord(schema) ? schema['minLength'] : undefined;

  return value === '' && typeof minLength === 'number' && minLength > 0 ? REQUIRED : undefined;
}

const matchesConstants = (branch: unknown, value: Record<string, unknown>): boolean => {
  const properties = isRecord(branch) ? branch['properties'] : undefined;
  if (!isRecord(properties)) {
    return false;
  }
  const constants = Object.entries(properties).filter(
    ([, prop]) => isRecord(prop) && prop['const'] !== undefined,
  );

  return (
    constants.length > 0 &&
    constants.every(([key, prop]) => isRecord(prop) && prop['const'] === value[key])
  );
};

const branchFor = (schema: Record<string, unknown>, value: Record<string, unknown>): unknown => {
  const branches = schema['oneOf'] ?? schema['anyOf'];

  return Array.isArray(branches)
    ? branches.find((branch: unknown) => matchesConstants(branch, value))
    : undefined;
};

const at = (path: string, key: string | number): string =>
  path === '' ? String(key) : `${path}.${String(key)}`;

const configuredByConnection = (key: string, value: Record<string, unknown>): boolean =>
  key === 'config' && isRecord(value['connection']);

function collect(schema: unknown, value: unknown, path: string): ConfigIssueDto[] {
  if (!isRecord(schema)) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown, index) => collect(schema['items'], item, at(path, index)));
  }
  if (!isRecord(value)) {
    return [];
  }
  const properties = isRecord(schema['properties']) ? schema['properties'] : {};
  const missing = requiredKeys(schema).flatMap((key) => {
    const message = missingValue(properties[key], value[key]);

    return message === undefined ? [] : [{ path: at(path, key), message }];
  });
  const nested = Object.entries(properties).flatMap(([key, prop]) =>
    configuredByConnection(key, value) ? [] : collect(prop, value[key], at(path, key)),
  );

  return [...missing, ...nested, ...collect(branchFor(schema, value), value, path)];
}

export const missingConfigIssues = (schema: unknown, config: unknown): ConfigIssueDto[] =>
  collect(schema, config ?? {}, '');

function withInlineConnection(
  provider: ProviderDto,
  providers: readonly ProviderDto[],
): Record<string, unknown> {
  const owned = new Set(provider.connectionFields ?? []);
  const connection = providers.find(
    (p) => p.kind === 'connection' && p.type === provider.connectionType,
  );
  if (owned.size === 0 || !connection) {
    return provider.configSchema;
  }

  return {
    ...provider.configSchema,
    required: [
      ...new Set([
        ...requiredKeys(provider.configSchema),
        ...requiredKeys(connection.configSchema).filter((key) => owned.has(key)),
      ]),
    ],
  };
}

interface ProviderUse {
  readonly type: string;
  readonly config?: unknown;
  readonly connection?: { readonly endpoint?: string | undefined } | undefined;
}

export function missingProviderConfig(
  providers: readonly ProviderDto[],
  kind: EndpointKind | 'input' | 'connection',
  use: ProviderUse,
  path: string,
): Record<string, string> {
  const provider = providers.find((p) => p.kind === kind && p.type === use.type);
  if (!provider || use.connection?.endpoint !== undefined) {
    return {};
  }
  const schema = use.connection
    ? forConnection(provider).configSchema
    : withInlineConnection(provider, providers);

  return Object.fromEntries(
    missingConfigIssues(schema, use.config).map((issue) => [
      `${path}.${issue.path}`,
      issue.message,
    ]),
  );
}

export const mergeErrors = <T>(parts: readonly Readonly<Record<string, T>>[]): Record<string, T> =>
  Object.fromEntries(parts.flatMap((part) => Object.entries(part)));

export const missingNotificationFields = (
  providers: readonly ProviderDto[],
  rules: JobDto['notifications'],
  path: string,
): Record<string, string> =>
  mergeErrors(
    rules.map((rule, index) => {
      const rulePath = `${path}.${String(index)}`;

      return {
        ...(rule.on.length === 0 && { [`${rulePath}.on`]: 'Pick at least one event' }),
        ...missingProviderConfig(
          providers,
          'notifier',
          rule.notifier,
          `${rulePath}.notifier.config`,
        ),
      };
    }),
  );
