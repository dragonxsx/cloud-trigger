import type { ApiClient } from './api';
import { chartTime, duration } from './format';

export type ChartPoint = Awaited<ReturnType<ApiClient['analytics']['timeseries']>>[number];
export type ChartBucket = 'hour' | 'day';
export type TimedValue = [number, number | null];

export interface ChartWindow {
  readonly from: string;
  readonly to: string;
}

const HOUR_MS = 3_600_000;
export const BUCKET_MS: Readonly<Record<ChartBucket, number>> = {
  hour: HOUR_MS,
  day: 24 * HOUR_MS,
};

export const LATENCY_TITLE: Readonly<Record<ChartBucket, string>> = {
  hour: 'p95 latency per hour',
  day: 'p95 latency per day',
};
const HIGHEST_LATENCY: Readonly<Record<ChartBucket, string>> = {
  hour: 'highest hourly p95',
  day: 'highest daily p95',
};

export const timeOf = (point: Pick<ChartPoint, 'bucket'>): number => Date.parse(point.bucket);

export const axisRange = (
  { from, to }: ChartWindow,
  bucketMs: number | undefined,
): { min: number; max: number } => {
  const start = Date.parse(from);

  return {
    min: bucketMs === undefined ? start : Math.floor(start / bucketMs) * bucketMs,
    max: Date.parse(to),
  };
};

const smallestStep = (times: readonly number[]): number | undefined => {
  let step: number | undefined;
  for (let i = 1; i < times.length; i += 1) {
    const prev = times[i - 1];
    const current = times[i];
    if (prev !== undefined && current !== undefined && current > prev) {
      step = step === undefined ? current - prev : Math.min(step, current - prev);
    }
  }

  return step;
};

export const withGaps = (
  points: readonly Pick<ChartPoint, 'bucket' | 'p95Ms'>[],
  bucketMs: number | undefined,
): TimedValue[] => {
  const sorted = points
    .map((p): TimedValue => [timeOf(p), p.p95Ms])
    .toSorted((a, b) => a[0] - b[0]);
  const step = bucketMs ?? smallestStep(sorted.map(([t]) => t));
  if (step === undefined) {
    return sorted;
  }

  return sorted.flatMap((point, i) => {
    const next = sorted[i + 1];

    return next !== undefined && next[0] - point[0] > step
      ? [point, [point[0] + step, null]]
      : [point];
  });
};

export const hasIsolatedPoint = (data: readonly TimedValue[]): boolean =>
  data.some(
    ([, value], i) =>
      value !== null && (data[i - 1]?.[1] ?? null) === null && (data[i + 1]?.[1] ?? null) === null,
  );

export const latencySummary = (data: readonly TimedValue[], bucket: ChartBucket): string => {
  const title = LATENCY_TITLE[bucket];
  const values = data.flatMap(([at, v]) => (v === null ? [] : [{ at, v }]));
  const highest = values.toSorted((a, b) => b.v - a.v)[0];
  const latest = values.at(-1);
  if (highest === undefined || latest === undefined) {
    return `${title}: no finished runs in this period.`;
  }

  return `${title}: ${HIGHEST_LATENCY[bucket]} ${duration(highest.v)} at ${chartTime(highest.at)}, latest ${duration(latest.v)} at ${chartTime(latest.at)}.`;
};
