import { isRecord } from '@cloud-trigger/core';

import type { ProviderDto } from './api';

const PATCH_DROPPED = new Set(['required', 'default']);

export function patchSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) {
    return schema.map((item: unknown) => patchSchema(item));
  }
  if (!isRecord(schema)) {
    return schema;
  }

  return Object.fromEntries(
    Object.entries(schema)
      .filter(([key]) => !PATCH_DROPPED.has(key))
      .map(([key, value]) => [key, patchSchema(value)]),
  );
}

export const asOverrides = (provider: ProviderDto): ProviderDto => {
  const schema = patchSchema(provider.configSchema);

  return isRecord(schema) ? { ...provider, configSchema: schema } : provider;
};

export function forConnection(provider: ProviderDto): ProviderDto {
  const owned = new Set(provider.connectionFields ?? []);
  const schema = provider.configSchema;
  const properties = schema['properties'];
  const required = schema['required'];
  if (owned.size === 0 || !isRecord(properties)) {
    return provider;
  }

  return {
    ...provider,
    configSchema: {
      ...schema,
      properties: Object.fromEntries(Object.entries(properties).filter(([key]) => !owned.has(key))),
      ...(Array.isArray(required) && {
        required: required.filter((key: unknown) => typeof key !== 'string' || !owned.has(key)),
      }),
    },
  };
}
