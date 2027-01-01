import {
  type ConfigError,
  type ConnectionRef,
  type Result,
  mergePatch,
  ok,
} from '@cloud-trigger/core';
import type { ConnectionService } from '@cloud-trigger/engine';
import { analyzeOpenApi } from '@cloud-trigger/openapi';

import type { AuditSnapshots } from '../../audit/snapshots.js';
import type { SpecFetcher } from '../../infra/http/spec-fetcher.js';
import { type Api, toApiError } from '../shared/api.js';
import type { JobRedactor } from '../shared/redaction.js';

export interface ConnectionsRouterDeps {
  readonly api: Api;
  readonly connectionService: ConnectionService;
  readonly redactor: JobRedactor;
  readonly specFetcher: SpecFetcher;
  readonly snapshots: AuditSnapshots;
}

export const connectionsHandlers = ({
  api,
  connectionService,
  redactor,
  specFetcher,
  snapshots,
}: ConnectionsRouterDeps) => {
  const connections = api.connections;
  const redact = redactor.redactConnection.bind(redactor);

  return {
    test: connections.test.handler(async ({ input, context, errors }) => {
      let config = input.config;
      let overlay = input.overlay?.config;
      if (input.key !== undefined) {
        const previous = await connectionService.get(input.key);
        if (previous.isErr()) {
          throw toApiError(errors, previous.error);
        }
        context.audit.describe({ resource: { name: previous.value.name } });
        config = redactor.restoreConnectionConfig(input, previous.value);
        if (input.overlay) {
          overlay = redactor.restoreOverlayConfig(input, input.overlay, previous.value);
        }
      }
      const tested = await connectionService.test({ type: input.type, config, overlay });
      if (tested.isErr()) {
        throw toApiError(errors, tested.error);
      }

      context.audit.succeeded({
        details: {
          type: input.type,
          environment: input.overlay?.environment ?? null,
          config: snapshots.redactedConnectionConfig(
            input.type,
            overlay === undefined ? config : mergePatch(config, overlay),
          ),
          reachable: tested.value.isOk(),
        },
      });

      return tested.value.match(
        ({ message }) => ({ ok: true, message }),
        ({ message }) => ({ ok: false, message }),
      );
    }),

    openapiPreview: connections.openapiPreview.handler(async ({ input, errors, signal }) => {
      const { source, ...options } = input;
      const fetched: Result<{ text: string; finalUrl: string | undefined }, ConfigError> =
        source.kind === 'text'
          ? ok({ text: source.text, finalUrl: undefined })
          : await specFetcher.fetchText(source.url, signal ?? new AbortController().signal);
      const analysis = fetched.andThen((spec) => analyzeOpenApi(spec.text, options, spec.finalUrl));
      if (analysis.isErr()) {
        throw toApiError(errors, analysis.error);
      }

      return analysis.value;
    }),

    list: connections.list.handler(async ({ input }) => {
      const page = await connectionService.list(input);

      return { items: page.items.map(redact), nextCursor: page.nextCursor, total: page.total };
    }),

    create: connections.create.handler(async ({ input, context, errors }) => {
      const created = await connectionService.create(input);
      if (created.isErr()) {
        throw toApiError(errors, created.error);
      }

      context.audit.succeeded({
        resource: { id: created.value.key, name: created.value.name },
        changes: snapshots.connection(undefined, created.value),
      });

      return redact(created.value);
    }),

    get: connections.get.handler(async ({ input, errors }) => {
      const connection = await connectionService.get(input.key);
      if (connection.isErr()) {
        throw toApiError(errors, connection.error);
      }

      return redact(connection.value);
    }),

    usages: connections.usages.handler(async ({ input }) => {
      const { jobs, groups, workflows } = await connectionService.usages(input.key);
      const endpoints = (refs: readonly ConnectionRef[]) =>
        refs.flatMap((ref) =>
          ref.key === input.key && ref.endpoint !== undefined ? [ref.endpoint] : [],
        );

      return {
        jobs: jobs.map((job) => ({
          id: job.id,
          name: job.name,
          enabled: job.enabled,
          endpoints: endpoints(job.connectionRefs),
        })),
        groups: groups.map((group) => ({
          id: group.id,
          name: group.name,
          endpoints: endpoints(group.connectionRefs),
        })),
        workflows: workflows.map((workflow) => ({
          id: workflow.id,
          name: workflow.name,
          enabled: workflow.enabled,
          endpoints: endpoints(workflow.connectionRefs),
        })),
      };
    }),

    update: connections.update.handler(async ({ input, context, errors }) => {
      const { expectedVersion, ...spec } = input;
      const previous = await connectionService.get(spec.key);
      if (previous.isErr()) {
        throw toApiError(errors, previous.error);
      }
      context.audit.describe({ resource: { name: previous.value.name } });
      const updated = await connectionService.update(
        spec.key,
        redactor.restoreConnection(spec, previous.value),
        expectedVersion,
      );
      if (updated.isErr()) {
        throw toApiError(errors, updated.error);
      }

      context.audit.succeeded({ changes: snapshots.connection(previous.value, updated.value) });

      return redact(updated.value);
    }),

    delete: connections.delete.handler(async ({ input, context, errors }) => {
      const previous = (await connectionService.get(input.key)).unwrapOr(undefined);
      context.audit.describe({ resource: { name: previous?.name ?? null } });
      const deleted = await connectionService.delete(input.key);
      if (deleted.isErr()) {
        throw toApiError(errors, deleted.error);
      }

      context.audit.succeeded({ changes: snapshots.connection(previous, undefined) });

      return { deleted: true };
    }),
  };
};

export class ConnectionsRouter {
  constructor(readonly handlers: ReturnType<typeof connectionsHandlers>) {}
}
