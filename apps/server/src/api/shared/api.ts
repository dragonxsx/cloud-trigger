import { type ApiMeta, type Contract, contract } from '@cloud-trigger/api-contract';
import {
  type ConfigError,
  type ConnectionInUseError,
  type EnvironmentInUseError,
  type DomainError,
  assertNever,
} from '@cloud-trigger/core';
import type { InferContractRouterErrorMap } from '@orpc/contract';
import { implement } from '@orpc/nest';
import type { ORPCErrorConstructorMap } from '@orpc/server';

import { type ApiAudit, AuditTrail } from '../../audit/api-audit.js';
import { type Authenticate, type Principal, hasScope } from '../../auth/authenticator.js';

export interface ApiInitialContext {
  readonly reqHeaders?: Headers;
  readonly source?: 'mcp';
}

const PUBLIC_PRINCIPAL: Principal = {
  subject: 'public',
  name: 'Public',
  via: 'anonymous',
  scopes: [],
};

const targetFieldOf = ({ audit }: ApiMeta, path: string | undefined) => {
  if (audit?.resourceType === 'connection' || audit?.resourceType === 'environment') {
    return 'key';
  }

  return path?.includes('{id}') === true ? 'id' : undefined;
};

export interface ApiDeps {
  readonly authenticator: Authenticate;
  readonly audit: ApiAudit;
}

export const createApi = ({ authenticator, audit }: ApiDeps) =>
  implement(contract)
    .$context<ApiInitialContext>()
    .use(async ({ context, next, procedure, errors }, input: unknown) => {
      const { meta, route } = procedure['~orpc'];
      const authenticate = async (): Promise<Principal> => {
        const result = await authenticator.authenticate(context.reqHeaders);
        if (result === 'setup_required') {
          throw errors.SETUP_REQUIRED({ message: 'Finish the setup wizard first' });
        }
        if (result === 'missing') {
          throw errors.UNAUTHORIZED({ message: 'Authentication required' });
        }
        if (result === 'invalid') {
          throw errors.UNAUTHORIZED({ message: 'Invalid credentials' });
        }

        return result;
      };
      const principal = meta.public === true ? PUBLIC_PRINCIPAL : await authenticate();
      const trail = new AuditTrail();

      return audit.observe(
        {
          meta: meta.audit,
          principal,
          source: context.source ?? 'api',
          input,
          targetField: targetFieldOf(meta, route.path),
          trail,
        },
        () => {
          if (meta.public !== true && !hasScope(principal, meta.minimumScope)) {
            throw errors.FORBIDDEN({ message: `Requires "${meta.minimumScope}" scope` });
          }

          return next({ context: { principal, audit: trail } });
        },
      );
    });

export type Api = ReturnType<typeof createApi>;

type KnownError =
  | ConfigError
  | ConnectionInUseError
  | EnvironmentInUseError
  | DomainError<
      | 'not_found'
      | 'version_conflict'
      | 'duplicate_run'
      | 'not_finished'
      | 'not_cancellable'
      | 'conflict'
      | 'setup_required'
      | 'invalid_credentials'
      | 'throttled'
    >;

export type ErrorFactories = Pick<
  ORPCErrorConstructorMap<InferContractRouterErrorMap<Contract>>,
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'INVALID_CONFIG'
  | 'SETUP_REQUIRED'
  | 'UNAUTHORIZED'
  | 'TOO_MANY_REQUESTS'
>;

export function toApiError(errors: ErrorFactories, error: KnownError): Error {
  switch (error.code) {
    case 'not_found':
      return errors.NOT_FOUND({ message: error.message });
    case 'invalid_config':
      return errors.INVALID_CONFIG({ message: error.message, data: { issues: [...error.issues] } });
    case 'setup_required':
      return errors.SETUP_REQUIRED({ message: error.message });
    case 'invalid_credentials':
      return errors.UNAUTHORIZED({ message: error.message });
    case 'throttled':
      return errors.TOO_MANY_REQUESTS({ message: error.message });
    case 'version_conflict':
    case 'duplicate_run':
    case 'not_finished':
    case 'not_cancellable':
    case 'conflict':
    case 'connection_in_use':
    case 'environment_in_use':
      return errors.CONFLICT({ message: error.message });
    default:
      return assertNever(error);
  }
}
