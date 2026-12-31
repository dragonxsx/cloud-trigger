import type { LiveProvider } from '@refinedev/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type RetryContext = {
  readonly signal: AbortSignal;
  readonly context: {
    readonly shouldRetry: (options: { error: unknown }) => boolean;
    readonly onRetry: () => (ok: boolean) => void;
  };
};
type Stream = AsyncIterable<{ id: string; jobId: string }>;

const { stream } = vi.hoisted(() => ({
  stream: vi.fn<(input: unknown, options: RetryContext) => Promise<Stream>>(),
}));

vi.mock('../lib/api', () => ({ client: { runs: { stream } } }));

class FakeChannel {
  static readonly posted: unknown[] = [];
  static listener: ((event: { data: unknown }) => void) | undefined;

  postMessage(message: unknown) {
    FakeChannel.posted.push(message);
  }

  addEventListener(_type: string, listener: (event: { data: unknown }) => void) {
    FakeChannel.listener = listener;
  }
}

const openUntilAborted = (signal: AbortSignal): Stream => ({
  [Symbol.asyncIterator]: () => ({
    next: () =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
  }),
});

const start = async () => {
  const live = await import('./live-provider');
  const seen: string[] = [];
  live.subscribeLiveStatus(() => seen.push(live.readLiveStatus().state));

  return { provider: live.createSharedRunStreamLiveProvider(), seen, state: live.readLiveStatus };
};

const subscribe = (provider: LiveProvider): unknown =>
  provider.subscribe({ channel: 'resources/runs', types: ['*'], callback: () => undefined });

const lastOptions = (): RetryContext => {
  const options = stream.mock.lastCall?.[1];
  if (options === undefined) {
    throw new Error('the stream was not opened');
  }

  return options;
};

const remote = (state: string) =>
  FakeChannel.listener?.({ data: { type: 'status', state, lastEventAt: null } });

describe('live status', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    FakeChannel.posted.length = 0;
    FakeChannel.listener = undefined;
    stream.mockReset();
    stream.mockImplementation((_input, { signal }) => Promise.resolve(openUntilAborted(signal)));
    vi.stubGlobal('window', globalThis);
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('BroadcastChannel', FakeChannel);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('starts as connecting and turns live with the stream', async () => {
    const { provider, state } = await start();
    expect(state().state).toBe('connecting');
    subscribe(provider);
    await vi.advanceTimersByTimeAsync(0);
    expect(state().state).toBe('live');
  });

  it('pauses when nothing subscribes shortly after start', async () => {
    const { state } = await start();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(state().state).toBe('paused');
    expect(FakeChannel.posted).toEqual([]);
  });

  it('hides a drop that recovers within the grace period', async () => {
    const { provider, seen } = await start();
    subscribe(provider);
    await vi.advanceTimersByTimeAsync(0);
    const settle = lastOptions().context.onRetry();
    await vi.advanceTimersByTimeAsync(3_000);
    settle(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(seen).not.toContain('reconnecting');
  });

  it('reports a longer drop even when retries keep failing', async () => {
    const { provider, state } = await start();
    subscribe(provider);
    await vi.advanceTimersByTimeAsync(0);
    lastOptions().context.onRetry()(false);
    await vi.advanceTimersByTimeAsync(3_000);
    const settle = lastOptions().context.onRetry();
    expect(state().state).toBe('live');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(state().state).toBe('reconnecting');
    settle(true);
    expect(state().state).toBe('live');
  });

  it('never reconnects or reports a drop after a deliberate stop', async () => {
    const { provider, seen, state } = await start();
    const key = subscribe(provider);
    await vi.advanceTimersByTimeAsync(0);
    const { signal, context } = lastOptions();
    expect(context.shouldRetry({ error: new Error('dropped') })).toBe(true);
    provider.unsubscribe(key);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(signal.aborted).toBe(true);
    expect(context.shouldRetry({ error: new Error('aborted') })).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(state().state).toBe('paused');
    expect(seen).not.toContain('reconnecting');
  });

  it('ignores another tab pausing while this tab is subscribed', async () => {
    const { provider, state } = await start();
    subscribe(provider);
    await vi.advanceTimersByTimeAsync(0);
    remote('paused');
    expect(state().state).toBe('live');
    remote('reconnecting');
    expect(state().state).toBe('reconnecting');
  });

  it('ignores the stream of other tabs while nothing here is subscribed', async () => {
    const { state } = await start();
    await vi.advanceTimersByTimeAsync(2_000);
    remote('live');
    expect(state().state).toBe('paused');
  });
});
