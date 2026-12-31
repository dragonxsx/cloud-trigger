import { useQuery, useQueryClient } from '@tanstack/react-query';

import { orpc } from '../lib/api';
import { FAILED_COUNT_INPUT } from '../lib/failed-runs';
import { useThrottledRunEvents } from './useThrottledRunEvents';

const POLL_MS = 60_000;
const LIVE_REFRESH_MS = 10_000;

export function useFailedRunCount(): number | undefined {
  const queryClient = useQueryClient();
  const options = orpc.runs.list.queryOptions({
    input: FAILED_COUNT_INPUT,
    select: (page) => page.total,
    refetchInterval: POLL_MS,
  });
  useThrottledRunEvents(
    LIVE_REFRESH_MS,
    () =>
      void queryClient.invalidateQueries(
        { queryKey: options.queryKey, exact: true },
        { cancelRefetch: false },
      ),
  );

  return useQuery(options).data;
}
