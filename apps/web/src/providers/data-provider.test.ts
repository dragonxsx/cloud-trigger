import { beforeEach, describe, expect, it, vi } from 'vitest';

const list = vi.hoisted(() => vi.fn<(input: unknown, options: unknown) => Promise<unknown>>());
vi.mock('../lib/api', () => ({ client: { auditLog: { list } } }));

const { dataProvider } = await import('./data-provider');

const query = async (filters: Record<string, string>) => {
  await dataProvider.getList({
    resource: 'audit-log',
    filters: Object.entries(filters).map(([field, value]) => ({
      field,
      operator: 'eq' as const,
      value,
    })),
  });

  const sent: unknown = JSON.parse(JSON.stringify(list.mock.lastCall?.[0]));

  return sent;
};

describe('audit log resource', () => {
  beforeEach(() => {
    list.mockReset().mockResolvedValue({ items: [], nextCursor: null, total: 0 });
  });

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
