import { describe, expect, it } from 'vitest';

import { triggerZone } from './job-summary';

const zoneOf = (type: string, config: unknown) => triggerZone({ type, config, jitterMs: 0 });

describe('triggerZone', () => {
  it('is the zone that the schedule is written in', () => {
    expect(zoneOf('cron', { timezone: 'Europe/London' })).toBe('Europe/London');
    expect(zoneOf('cron', {})).toBe('UTC');
    expect(zoneOf('rrule', {})).toBe('UTC');
    expect(zoneOf('interval', { every: 1 })).toBeUndefined();
  });
});
