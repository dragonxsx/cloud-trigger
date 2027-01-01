import { useQueryClient } from '@tanstack/react-query';

import { orpc } from '../lib/api';
import { useThrottledRunEvents } from './useThrottledRunEvents';

export function useLiveAnalyticsRefresh(intervalMs: number): void {
  const queryClient = useQueryClient();
  useThrottledRunEvents(
    intervalMs,
    () => void queryClient.invalidateQueries({ queryKey: orpc.analytics.key() }),
  );
}
