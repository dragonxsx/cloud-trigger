const MIN_REFRESH_MS = 10_000;
const MAX_REFRESH_MS = 3_600_000;

export const previewRefreshMs = (times: readonly string[], now: number): number | false => {
  const [next] = times;
  if (next === undefined) {
    return false;
  }

  return Math.min(MAX_REFRESH_MS, Math.max(MIN_REFRESH_MS, Date.parse(next) - now));
};

export const upcomingTimes = (times: readonly string[], now: number): readonly string[] => {
  const ahead = times.filter((time) => Date.parse(time) > now);

  return ahead.length > 0 ? ahead : times;
};
