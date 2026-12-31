import { useSyncExternalStore } from 'react';

export const CLOCK_TICK_MS = 5_000;

export interface Clock {
  readonly read: () => number;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createClock(time: () => number = Date.now, tickMs = CLOCK_TICK_MS): Clock {
  const listeners = new Set<() => void>();
  let current = time();
  let timer: ReturnType<typeof setInterval> | undefined;
  const tick = () => {
    current = time();
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    read: () => {
      const actual = time();
      if (Math.abs(actual - current) >= tickMs) {
        current = actual;
      }

      return current;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      timer ??= setInterval(tick, tickMs);

      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          clearInterval(timer);
          timer = undefined;
        }
      };
    },
  };
}

const clock = createClock();

export const useNow = (): number => useSyncExternalStore(clock.subscribe, clock.read);
