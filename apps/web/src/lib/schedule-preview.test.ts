import { describe, expect, it } from 'vitest';

import { previewRefreshMs, upcomingTimes } from './schedule-preview';

const NOW = Date.parse('2026-03-01T10:00:00.000Z');
const at = (seconds: number) => new Date(NOW + seconds * 1_000).toISOString();

describe('previewRefreshMs', () => {
  it('refreshes when the first time passes, within sensible limits', () => {
    expect(previewRefreshMs([at(90), at(180)], NOW)).toBe(90_000);
    expect(previewRefreshMs([at(-5)], NOW)).toBe(10_000);
    expect(previewRefreshMs([at(90 * 86_400)], NOW)).toBe(3_600_000);
  });

  it('does not refresh a preview without times', () => {
    expect(previewRefreshMs([], NOW)).toBe(false);
  });
});

describe('upcomingTimes', () => {
  it('leaves out times that have passed', () => {
    expect(upcomingTimes([at(-5), at(5)], NOW)).toEqual([at(5)]);
  });

  it('keeps the list rather than emptying the panel until it refreshes', () => {
    expect(upcomingTimes([at(-10), at(-5)], NOW)).toEqual([at(-10), at(-5)]);
  });
});
