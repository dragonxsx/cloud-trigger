import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createClock } from './clock';

describe('createClock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds one value between ticks and moves on at each tick', () => {
    const clock = createClock(Date.now, 5_000);
    const listener = vi.fn<() => void>();
    const stop = clock.subscribe(listener);

    vi.advanceTimersByTime(4_999);
    expect(clock.read()).toBe(1_000_000);
    expect(listener).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(clock.read()).toBe(1_005_000);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });

  it('shares one timer and stops it with the last subscriber', () => {
    const clock = createClock(Date.now, 5_000);
    const stopFirst = clock.subscribe(() => undefined);
    const stopSecond = clock.subscribe(() => undefined);
    expect(vi.getTimerCount()).toBe(1);

    stopFirst();
    expect(vi.getTimerCount()).toBe(1);
    stopSecond();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('catches up on read after time without subscribers', () => {
    const clock = createClock(Date.now, 5_000);
    vi.advanceTimersByTime(60_000);

    expect(clock.read()).toBe(1_060_000);
  });
});
