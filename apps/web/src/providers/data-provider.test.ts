import { beforeEach, describe, expect, it, vi } from 'vitest';

const list = vi.hoisted(() => vi.fn<(input: unknown, options: unknown) => Promise<unknown>>());
vi.mock('../lib/api', () => ({
  client: { auditLog: { list }, jobs: { list }, runs: { list } },
}));

const { dataProvider } = await import('./data-provider');

const queryResource = async (resource: string, filters: Record<string, string | boolean>) => {
  await dataProvider.getList({
    resource,
    filters: Object.entries(filters).map(([field, value]) => ({
      field,
      operator: 'eq' as const,
      value,
    })),
  });

  const sent: unknown = JSON.parse(JSON.stringify(list.mock.lastCall?.[0]));

  return sent;
};
const query = (filters: Record<string, string>) => queryResource('audit-log', filters);

beforeEach(() => {
  list.mockReset().mockResolvedValue({ items: [], nextCursor: null, total: 0 });
});

describe('audit log resource', () => {
  it('ignores filters the API would refuse, such as retired actions and ids without a kind', async () => {
    const page = { limit: 20, offset: 0 };
    expect(await query({ action: 'job.retired', actorKind: 'robot', outcome: 'maybe' })).toEqual(
      page,
    );
    expect(await query({ actorId: 'u1', resourceId: 'j1' })).toEqual(page);
    expect(await query({ actorKind: 'user', actorId: 'u1' })).toEqual({
      ...page,
      actorKind: 'user',
      actorId: 'u1',
    });
  });

  it('sends the filters as the API expects them and drops dates it cannot read', async () => {
    const from = '2026-03-01T00:00:00.000Z';
    await dataProvider.getList({
      resource: 'audit-log',
      pagination: { currentPage: 3, pageSize: 50 },
      filters: [
        { field: 'actorKind', operator: 'eq', value: 'user' },
        { field: 'from', operator: 'eq', value: from },
        { field: 'to', operator: 'eq', value: 'soon' },
      ],
    });
    expect(list).toHaveBeenCalledWith(
      { limit: 50, offset: 100, actorKind: 'user', from },
      expect.anything(),
    );
  });
});

describe('jobs resource', () => {
  const page = { limit: 20, offset: 0 };

  it('sends filters restored from the URL as the API expects them', async () => {
    const groupId = '0198f0c0-0000-7000-8000-000000000001';
    expect(
      await queryResource('jobs', {
        search: 'ledger',
        groupId,
        tag: 'billing',
        environment: 'production',
        state: 'paused',
        failing: 'true',
        slaBreached: 'true',
        enabled: 'false',
        inWorkflow: false,
      }),
    ).toEqual({
      ...page,
      search: 'ledger',
      groupId,
      tag: 'billing',
      environment: 'production',
      state: 'paused',
      failing: true,
      slaBreached: true,
      enabled: false,
      inWorkflow: false,
    });
  });

  it('drops filters the API would refuse', async () => {
    expect(
      await queryResource('jobs', {
        groupId: 'payments',
        state: 'asleep',
        failing: 'maybe',
        slaBreached: 'maybe',
        environment: 'Not A Key',
      }),
    ).toEqual(page);
  });
});

describe('runs resource', () => {
  const page = { limit: 20, offset: 0 };

  it('sends the finish period, the failure key and flags restored from the URL', async () => {
    const finishedFrom = '2026-03-01T00:00:00.000Z';
    const finishedTo = '2026-03-02T00:00:00.000Z';
    expect(
      await queryResource('runs', {
        finishedFrom,
        finishedTo,
        failureKey: 'http_assertion:500',
        errorCode: 'http_assertion',
        late: 'true',
        acknowledged: 'false',
      }),
    ).toEqual({
      ...page,
      finishedFrom,
      finishedTo,
      failureKey: 'http_assertion:500',
      errorCode: 'http_assertion',
      late: true,
      acknowledged: false,
    });
  });

  it('drops dates and flags it cannot read', async () => {
    expect(
      await queryResource('runs', {
        finishedFrom: 'yesterday',
        finishedTo: '',
        errorCode: '',
        late: 'maybe',
      }),
    ).toEqual(page);
  });
});
