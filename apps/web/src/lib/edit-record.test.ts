import { nameTaken, versionConflict } from '@cloud-trigger/core';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import { isVersionConflict, loadOnceOptions } from './edit-record';

const KEY = ['groups', 'one', 'g1'];
const settle = () => new Promise((done) => setTimeout(done, 10));

const loadedRecord = async () => {
  const saved = { name: 'Payments', version: 1 };
  const queryFn = vi.fn<() => Promise<typeof saved>>(() => Promise.resolve({ ...saved }));
  const client = new QueryClient();
  const observer = new QueryObserver(client, {
    queryKey: KEY,
    queryFn,
    ...loadOnceOptions(false),
  });
  const stop = observer.subscribe(() => undefined);
  await settle();
  observer.setOptions({ queryKey: KEY, queryFn, ...loadOnceOptions(true) });

  return { saved, queryFn, client, observer, stop };
};

describe('loadOnceOptions', () => {
  it('keeps the loaded record when a conflict or a live event invalidates it', async () => {
    const { saved, queryFn, client, observer, stop } = await loadedRecord();
    const before = observer.getCurrentResult().data;
    Object.assign(saved, { name: 'Changed elsewhere', version: 2 });
    await client.invalidateQueries({ queryKey: ['groups'] });

    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(observer.getCurrentResult().data).toBe(before);
    stop();
  });

  it('delivers a new record on reload, even when nothing changed on the server', async () => {
    const { saved, observer, stop } = await loadedRecord();
    const before = observer.getCurrentResult().data;
    const { data } = await observer.refetch();

    expect(data).toEqual(saved);
    expect(data).not.toBe(before);
    stop();
  });

  it('fetches a record cached by another page again before the first load counts', async () => {
    const client = new QueryClient();
    client.setQueryData(KEY, { version: 1 });
    const observer = new QueryObserver(client, {
      queryKey: KEY,
      queryFn: () => Promise.resolve({ version: 2 }),
      ...loadOnceOptions(false),
    });
    const stop = observer.subscribe(() => undefined);

    expect(observer.getCurrentResult()).toMatchObject({ isFetching: true });
    await settle();
    expect(observer.getCurrentResult()).toMatchObject({
      isFetching: false,
      isFetchedAfterMount: true,
      data: { version: 2 },
    });
    stop();
  });
});

describe('isVersionConflict', () => {
  it('tells an outdated record from a name that is taken', () => {
    const { message } = versionConflict('Group', 'g1');

    expect(isVersionConflict({ statusCode: 409, message })).toBe(true);
    expect(isVersionConflict({ statusCode: 500, message })).toBe(false);
    expect(
      isVersionConflict({ statusCode: 409, message: nameTaken('group', 'Payments').message }),
    ).toBe(false);
  });
});
