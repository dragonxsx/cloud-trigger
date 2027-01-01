import { describe, expect, it } from 'vitest';

import { BUCKET_MS, axisRange, hasIsolatedPoint, latencySummary, withGaps } from './chart-data';
import { chartTime } from './format';

const at = (iso: string): number => Date.parse(iso);
const point = (bucket: string, p95Ms: number | null) => ({ bucket, p95Ms });

describe('axisRange', () => {
  const window = { from: '2026-12-30T10:25:00.000Z', to: '2026-12-31T10:25:00.000Z' };

  it('starts at the bucket that holds the start of the window', () => {
    expect(axisRange(window, BUCKET_MS.hour)).toEqual({
      min: at('2026-12-30T10:00:00.000Z'),
      max: at(window.to),
    });
    expect(axisRange(window, BUCKET_MS.day).min).toBe(at('2026-12-30T00:00:00.000Z'));
  });

  it('keeps the exact start when it is already a bucket start or the bucket is unknown', () => {
    const aligned = { ...window, from: '2026-12-30T10:00:00.000Z' };
    expect(axisRange(aligned, BUCKET_MS.hour).min).toBe(at(aligned.from));
    expect(axisRange(window, undefined).min).toBe(at(window.from));
  });
});

describe('withGaps', () => {
  it('sorts points and breaks the line after a missing bucket', () => {
    const points = [
      point('2026-12-30T13:00:00.000Z', 30),
      point('2026-12-30T10:00:00.000Z', 10),
      point('2026-12-30T11:00:00.000Z', 20),
    ];

    expect(withGaps(points, BUCKET_MS.hour)).toEqual([
      [at('2026-12-30T10:00:00.000Z'), 10],
      [at('2026-12-30T11:00:00.000Z'), 20],
      [at('2026-12-30T12:00:00.000Z'), null],
      [at('2026-12-30T13:00:00.000Z'), 30],
    ]);
    expect(withGaps(points, undefined)).toEqual(withGaps(points, BUCKET_MS.hour));
  });

  it('leaves a single point alone when the bucket is unknown', () => {
    expect(withGaps([point('2026-12-30T10:00:00.000Z', 10)], undefined)).toHaveLength(1);
  });
});

describe('hasIsolatedPoint', () => {
  it('finds a value with no neighbour on either side', () => {
    expect(
      hasIsolatedPoint([
        [1, 5],
        [2, null],
        [3, 5],
        [4, 6],
      ]),
    ).toBe(true);
    expect(
      hasIsolatedPoint([
        [1, 5],
        [2, 6],
      ]),
    ).toBe(false);
  });
});

describe('latencySummary', () => {
  const first = at('2026-12-30T10:00:00.000Z');
  const last = at('2026-12-30T11:00:00.000Z');

  it('says that the highest value is the highest hourly or daily p95', () => {
    const data: [number, number | null][] = [
      [first, 5000],
      [last, 1000],
    ];

    expect(latencySummary(data, 'hour')).toBe(
      `p95 latency per hour: highest hourly p95 5s at ${chartTime(first)}, latest 1s at ${chartTime(last)}.`,
    );
    expect(latencySummary(data, 'day')).toContain('p95 latency per day: highest daily p95 5s');
  });

  it('says when nothing finished', () => {
    expect(latencySummary([[first, null]], 'hour')).toBe(
      'p95 latency per hour: no finished runs in this period.',
    );
  });
});
