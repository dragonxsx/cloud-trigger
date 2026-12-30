import { isRecord } from '../shared/guards.js';
import type { JsonSchema } from './sdk.js';

export const REDACTED = '***';

const discriminatorMatches = (branch: JsonSchema | boolean, value: unknown): boolean => {
  if (typeof branch === 'boolean' || branch.properties === undefined || !isRecord(value)) {
    return true;
  }

  return Object.entries(branch.properties).every(
    ([key, property]) =>
      typeof property === 'boolean' ||
      property.const === undefined ||
      value[key] === undefined ||
      value[key] === property.const,
  );
};

const jsonTypesOf = (value: unknown): readonly string[] => {
  if (Array.isArray(value)) {
    return ['array'];
  }
  if (typeof value === 'number') {
    return Number.isInteger(value) ? ['number', 'integer'] : ['number'];
  }

  return [value === null ? 'null' : typeof value];
};

const admitsType = (schema: JsonSchema | boolean, value: unknown): boolean => {
  if (typeof schema === 'boolean' || schema.type === undefined || value === undefined) {
    return true;
  }
  const admitted: readonly unknown[] = [schema.type].flat();

  return jsonTypesOf(value).some((type) => admitted.includes(type));
};

const branchFits = (branch: JsonSchema | boolean, value: unknown): boolean =>
  admitsType(branch, value) && discriminatorMatches(branch, value);

const alternatives = (schema: JsonSchema): readonly (JsonSchema | boolean)[] => [
  ...(schema.anyOf ?? []),
  ...(schema.oneOf ?? []),
];

const schemaBranches = (schema: JsonSchema, value: unknown): readonly (JsonSchema | boolean)[] => [
  ...alternatives(schema).filter((branch) => discriminatorMatches(branch, value)),
  ...(schema.allOf ?? []),
];

const fittingBranches = (schema: JsonSchema, value: unknown): readonly (JsonSchema | boolean)[] => [
  ...alternatives(schema).filter((branch) => branchFits(branch, value)),
  ...(schema.allOf ?? []),
];

const isDescribed = (schema: JsonSchema, value: unknown): boolean => {
  const branches = alternatives(schema);

  return (
    admitsType(schema, value) &&
    (branches.length === 0 || branches.some((branch) => branchFits(branch, value)))
  );
};

const describesKey = (
  schema: JsonSchema | boolean,
  value: Readonly<Record<string, unknown>>,
  key: string,
): boolean => {
  if (typeof schema === 'boolean') {
    return schema;
  }
  const branches = fittingBranches(schema, value);
  const isOpen =
    schema.properties === undefined &&
    schema.additionalProperties === undefined &&
    branches.length === 0;

  return (
    isOpen ||
    schema.properties?.[key] !== undefined ||
    (schema.additionalProperties !== undefined && schema.additionalProperties !== false) ||
    branches.some((branch) => describesKey(branch, value, key))
  );
};

const hideUndescribed = (
  schema: JsonSchema,
  value: unknown,
  leaf: (secret: unknown) => unknown,
): unknown =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          describesKey(schema, value, key) ? item : leaf(item),
        ]),
      )
    : value;

export interface MapSecretsOptions {
  readonly undescribedIsSecret?: boolean;
}

const propertySchema = (schema: JsonSchema, key: string): JsonSchema | boolean | undefined =>
  schema.properties?.[key] ?? schema.additionalProperties;

const describesMembers = (schema: JsonSchema): boolean =>
  schema.properties !== undefined || typeof schema.additionalProperties === 'object';

export function mapSecrets(
  schema: JsonSchema | boolean | undefined,
  value: unknown,
  leaf: (secret: unknown) => unknown,
  options: MapSecretsOptions = {},
): unknown {
  return options.undescribedIsSecret === true && typeof schema === 'object'
    ? mapDescribed(schema, hideUndescribed(schema, value, leaf), leaf, options)
    : mapDescribed(schema, value, leaf, options);
}

function mapDescribed(
  schema: JsonSchema | boolean | undefined,
  value: unknown,
  leaf: (secret: unknown) => unknown,
  options: MapSecretsOptions,
): unknown {
  if (schema === undefined || typeof schema === 'boolean') {
    return value;
  }
  if (schema['secret'] === true) {
    return leaf(value);
  }

  const strict = options.undescribedIsSecret === true;
  if (strict && !isDescribed(schema, value)) {
    return leaf(value);
  }

  const branches = strict ? fittingBranches(schema, value) : schemaBranches(schema, value);
  const result = branches.reduce<unknown>(
    (current, branch) => mapDescribed(branch, current, leaf, options),
    value,
  );

  if (isRecord(result) && describesMembers(schema)) {
    return Object.fromEntries(
      Object.entries(result).map(([key, v]) => [
        key,
        mapSecrets(propertySchema(schema, key), v, leaf, options),
      ]),
    );
  }
  if (Array.isArray(result) && schema.items !== undefined && !Array.isArray(schema.items)) {
    const items = schema.items;

    return result.map((item: unknown) => mapSecrets(items, item, leaf, options));
  }

  return result;
}

export const redactSecret = (value: unknown): unknown =>
  value === undefined || value === null ? value : REDACTED;

export const redactBySchema = (schema: JsonSchema | boolean | undefined, value: unknown): unknown =>
  mapSecrets(schema, value, redactSecret);

export function restoreRedacted(
  schema: JsonSchema | boolean | undefined,
  next: unknown,
  previous: unknown,
): unknown {
  if (schema === undefined || typeof schema === 'boolean') {
    return next;
  }
  if (schema['secret'] === true) {
    return next === REDACTED ? previous : next;
  }

  const result = schemaBranches(schema, next).reduce<unknown>(
    (current, branch) => restoreRedacted(branch, current, previous),
    next,
  );
  if (isRecord(result) && describesMembers(schema)) {
    const prev = isRecord(previous) ? previous : {};

    return Object.fromEntries(
      Object.entries(result).map(([key, v]) => [
        key,
        restoreRedacted(propertySchema(schema, key), v, prev[key]),
      ]),
    );
  }
  if (Array.isArray(result) && schema.items !== undefined && !Array.isArray(schema.items)) {
    const items = schema.items;
    const prev = Array.isArray(previous) ? previous : [];

    return result.map((item: unknown, i) => restoreRedacted(items, item, prev[i]));
  }

  return result;
}
