import { beforeEach, describe, expect, it, vi } from 'vitest';

const list = vi.hoisted(() => vi.fn<(input: unknown, options: unknown) => Promise<unknown>>());
vi.mock('../lib/api', () => ({ client: { auditLog: { list } } }));

const { dataProvider } = await import('./data-provider');

describe('audit log resource', () => {
  beforeEach(() => {
    list.mockReset().mockResolvedValue({ items: [], nextCursor: null, total: 0 });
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
