import {
  ConnectionKey,
  EndpointKey,
  type EndpointKind,
  assertNever,
  endpointProvider,
} from '@cloud-trigger/core';
import type { FormErrors, UseFormReturnType } from '@mantine/form';

import type { ConnectionSpecDto, ProviderDto } from '../../lib/api';
import { mergeErrors, missingProviderConfig } from '../../lib/missing-config';
import type { OverlayValues } from './overlays';

export interface ProviderRefValues {
  type: string;
  config: unknown;
}

export interface EndpointFields {
  key: string;
  name: string;
  description: string;
}

export type EndpointValues =
  | (EndpointFields & { target: ProviderRefValues })
  | (EndpointFields & { source: ProviderRefValues })
  | (EndpointFields & { notifier: ProviderRefValues });

export const ENDPOINT_FIELD = {
  target: 'target',
  trigger: 'source',
  notifier: 'notifier',
} as const satisfies Record<EndpointKind, string>;

export const endpointOf = (
  fields: EndpointFields,
  kind: EndpointKind,
  ref: ProviderRefValues,
): EndpointValues => {
  switch (kind) {
    case 'target':
      return { ...fields, target: ref };
    case 'trigger':
      return { ...fields, source: ref };
    case 'notifier':
      return { ...fields, notifier: ref };
    default:
      return assertNever(kind);
  }
};

export interface ConnectionFormValues {
  key: string;
  name: string;
  description: string;
  type: string;
  config: unknown;
  endpoints: EndpointValues[];
  overlays: OverlayValues[];
  version?: number;
}

export type ConnectionForm = UseFormReturnType<
  ConnectionFormValues,
  (values: ConnectionFormValues) => ConnectionSpecDto & { expectedVersion?: number }
>;

export const blankConnection: ConnectionFormValues = {
  key: '',
  name: '',
  description: '',
  type: 'http',
  config: { baseUrl: 'https://', auth: { type: 'none' } },
  endpoints: [],
  overlays: [],
};

export const toConnectionSpec = ({
  version,
  ...v
}: ConnectionFormValues): ConnectionSpecDto & { expectedVersion?: number } => ({
  key: v.key.trim(),
  name: v.name,
  description: v.description,
  type: v.type,
  config: v.config,
  endpoints: v.endpoints,
  overlays: v.overlays,
  ...(version !== undefined && { expectedVersion: version }),
});

const keyError = (schema: typeof ConnectionKey, value: string): string | undefined => {
  const trimmed = value.trim();
  if (trimmed === '') {
    return 'Required';
  }
  const parsed = schema.safeParse(trimmed);

  return parsed.success ? undefined : (parsed.error.issues[0]?.message ?? 'Not a valid key');
};

const endpointErrors = (
  providers: readonly ProviderDto[],
  endpoints: readonly EndpointValues[],
  index: number,
): FormErrors => {
  const endpoint = endpoints[index];
  if (endpoint === undefined) {
    return {};
  }
  const duplicate = endpoints.some(
    (other, i) => i < index && other.key !== '' && other.key === endpoint.key,
  );
  const { kind, ref } = endpointProvider(endpoint);

  return {
    [`endpoints.${String(index)}.key`]: duplicate
      ? 'Another endpoint already uses this key'
      : keyError(EndpointKey, endpoint.key),
    ...missingProviderConfig(
      providers,
      kind,
      { ...ref, connection: {} },
      `endpoints.${String(index)}.${ENDPOINT_FIELD[kind]}.config`,
    ),
  };
};

export const connectionValidator =
  (providers: readonly ProviderDto[]) =>
  (values: ConnectionFormValues): FormErrors =>
    mergeErrors<FormErrors[string]>([
      { key: keyError(ConnectionKey, values.key) },
      missingProviderConfig(providers, 'connection', values, 'config'),
      ...values.endpoints.map((_, index) => endpointErrors(providers, values.endpoints, index)),
      ...values.overlays.map((overlay, index) => ({
        [`overlays.${String(index)}.environment`]:
          overlay.environment === '' ? 'Pick an environment' : undefined,
      })),
    ]);
