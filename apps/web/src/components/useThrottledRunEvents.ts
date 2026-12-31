import { useSubscription } from '@refinedev/core';
import { useEffect, useRef } from 'react';

export function useThrottledRunEvents(intervalMs: number, refresh: () => void): void {
  const last = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useSubscription({
    channel: 'resources/runs',
    types: ['*'],
    onLiveEvent: () => {
      if (timer.current !== undefined) {
        return;
      }
      const wait = Math.max(0, last.current + intervalMs - Date.now());
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        last.current = Date.now();
        refresh();
      }, wait);
    },
  });
}
