import { type ApiMeta, contract } from '@cloud-trigger/api-contract';
import { ContractProcedure, type ContractRouter } from '@orpc/contract';
import { describe, expect, it } from 'vitest';

interface Route {
  readonly path: string;
  readonly method: string;
  readonly meta: ApiMeta;
}

const routesOf = (node: ContractRouter<ApiMeta>, path: readonly string[] = []): Route[] =>
  node instanceof ContractProcedure
    ? [
        {
          path: path.join('.'),
          method: node['~orpc'].route.method ?? 'POST',
          meta: node['~orpc'].meta,
        },
      ]
    : Object.entries(node).flatMap(([key, child]) => routesOf(child, [...path, key]));

const routes = routesOf(contract);
const pathsWhere = (matches: (route: Route) => boolean) =>
  routes.filter(matches).map((route) => route.path);

const CHANGES_NOTHING = [
  'jobs.validate',
  'connections.openapiPreview',
  'setup.verifyToken',
  'setup.testDatabase',
  'setup.testOidc',
];
const SENSITIVE_READS = ['jobs.export', 'auditLog.list'];

describe('audit coverage of the contract', () => {
  it('audits every route that is not a GET, except those that change nothing', () => {
    expect(
      pathsWhere(({ method, meta }) => method !== 'GET' && meta.audit === undefined).toSorted(),
    ).toEqual(CHANGES_NOTHING.toSorted());
  });

  it('audits only the sensitive GET routes', () => {
    expect(
      pathsWhere(({ method, meta }) => method === 'GET' && meta.audit !== undefined).toSorted(),
    ).toEqual(SENSITIVE_READS.toSorted());
  });

  it('keeps the scope of admin and public routes', () => {
    const admin = routes.filter(({ path }) =>
      /^(users|apiKeys|authSettings|auditLog)\.|^jobs\.(import|export)$/.test(path),
    );
    expect(admin.length).toBeGreaterThan(10);
    expect(admin.filter(({ meta }) => meta.minimumScope !== 'admin')).toEqual([]);
    expect(pathsWhere(({ meta }) => meta.public === true).toSorted()).toEqual([
      'auth.config',
      'auth.login',
      'setup.complete',
      'setup.status',
      'setup.testDatabase',
      'setup.testOidc',
      'setup.verifyToken',
    ]);
  });
});
