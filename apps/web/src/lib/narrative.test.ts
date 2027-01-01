import { describe, expect, it } from 'vitest';

import { dateTime } from './format';
import { localizeNarrative } from './narrative';

const LINE = 'Scheduled; the next run is due at 2026-07-01 10:05:40 UTC.';
const DUE = '2026-07-01T10:05:40Z';

describe('localizeNarrative', () => {
  it('shows server times in the time zone of the viewer, with their seconds', () => {
    expect(localizeNarrative(LINE)).toBe(`Scheduled; the next run is due at ${dateTime(DUE)}.`);
    expect(localizeNarrative(LINE)).toContain(':40');
  });

  it('shows the time zone of the job, and the viewer time beside it when they differ', () => {
    const line = localizeNarrative(LINE, 'Asia/Kathmandu');

    expect(line).toContain(dateTime(DUE, 'Asia/Kathmandu'));
    expect(line).toMatch(/\(\d{2}:\d{2} your time\)\.$/);
  });

  it('converts every time in the line and leaves other text alone', () => {
    const line = localizeNarrative('At 2026-07-01 10:00:00 UTC, for 2026-07-01 09:59:30 UTC.');

    expect(line).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(localizeNarrative('Runs only as a step of its workflow.')).toBe(
      'Runs only as a step of its workflow.',
    );
  });
});
