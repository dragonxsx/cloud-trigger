import { describe, expect, it } from 'vitest';

import { triggerSummary } from './job-summary';
import { describeRrule } from './rrule-text';

const FRIDAY_6PM = '2026-01-30T18:00';

const text = (rule: string, exdates: readonly string[] = []) =>
  describeRrule({ rule, start: FRIDAY_6PM, exdates });

const summary = (config: Record<string, unknown>) =>
  triggerSummary({ trigger: { type: 'rrule', config, jitterMs: 0 } });

describe('describeRrule', () => {
  it.each([
    ['FREQ=MONTHLY;BYDAY=-1FR', 'Every month on the last Friday at 18:00'],
    ['RRULE:FREQ=MONTHLY;BYDAY=1MO,3MO', 'Every month on the 1st Monday and 3rd Monday at 18:00'],
    ['FREQ=MONTHLY;BYMONTHDAY=1,15', 'Every month on the 1st and 15th at 18:00'],
    ['FREQ=MONTHLY;BYMONTHDAY=-1', 'Every month on the last day at 18:00'],
    ['FREQ=MONTHLY;INTERVAL=3;BYMONTHDAY=1', 'Every 3 months on the 1st at 18:00'],
    ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9', 'Every weekday at 09:00'],
    ['FREQ=WEEKLY;BYDAY=WE,MO', 'Every week on Monday, Wednesday at 18:00'],
    ['FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', 'Every 2 weeks on Monday at 18:00'],
    ['FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR,SA,SU', 'Every day at 18:00'],
    ['FREQ=DAILY;BYHOUR=9,17;BYMINUTE=30', 'Every day at 09:30 and 17:30'],
    ['FREQ=DAILY;BYHOUR=17,9,13;BYMINUTE=0', 'Every day at 09:00, 13:00 and 17:00'],
    ['FREQ=DAILY;INTERVAL=2;BYSECOND=0', 'Every 2 days at 18:00'],
    ['FREQ=DAILY;BYDAY=MO,WE', 'Every week on Monday, Wednesday at 18:00'],
    ['FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', 'Every weekday at 18:00'],
    ['FREQ=DAILY;BYMONTH=1', 'Every day in January at 18:00'],
    ['FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=25', 'Every December on the 25th at 18:00'],
    ['FREQ=YEARLY;BYMONTH=9;BYDAY=1MO', 'Every September on the 1st Monday at 18:00'],
    ['FREQ=HOURLY;INTERVAL=6', 'Every 6 hours'],
    ['FREQ=MINUTELY;INTERVAL=15;COUNT=4', 'Every 15 minutes, 4 times'],
  ])('describes %s', (rule, expected) => {
    expect(text(rule)).toBe(expected);
  });

  it('takes a missing day from the start', () => {
    expect(text('FREQ=WEEKLY')).toBe('Every week on Friday at 18:00');
    expect(text('FREQ=MONTHLY')).toBe('Every month on the 30th at 18:00');
    expect(text('FREQ=YEARLY')).toBe('Every January on the 30th at 18:00');
    expect(text('FREQ=YEARLY;BYMONTH=3')).toBe('Every March on the 30th at 18:00');
  });

  it('says when the rule ends and how many dates it skips', () => {
    expect(text('FREQ=DAILY;COUNT=1')).toBe('Every day at 18:00, 1 time');
    expect(text('FREQ=DAILY;UNTIL=20261231T235959Z')).toBe('Every day at 18:00, until 31 Dec 2026');
    expect(text('FREQ=MONTHLY;BYDAY=-1FR', ['2026-12-25'])).toBe(
      'Every month on the last Friday at 18:00, skipping 1 date',
    );
    expect(text('FREQ=DAILY', ['2026-12-25', '2026-12-26'])).toBe(
      'Every day at 18:00, skipping 2 dates',
    );
  });

  it.each([
    'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1',
    'FREQ=MONTHLY;BYDAY=1MO,1TU,1WE,1TH,1FR',
    'FREQ=MONTHLY;BYDAY=FR',
    'FREQ=MONTHLY;BYDAY=FR;BYMONTHDAY=13',
    'FREQ=MONTHLY;INTERVAL=2;BYMONTH=1,7;BYMONTHDAY=1',
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR,SA,SU',
    'FREQ=WEEKLY;BYDAY=MO;BYMONTH=6',
    'FREQ=DAILY;INTERVAL=2;BYDAY=MO,TU,WE,TH,FR',
    'FREQ=DAILY;BYMONTHDAY=1',
    'FREQ=DAILY;BYHOUR=1,2,3,4',
    'FREQ=DAILY;BYSECOND=30',
    'FREQ=YEARLY;BYDAY=MO,TU,WE,TH,FR',
    'FREQ=YEARLY;BYMONTH=1;BYDAY=MO,TU,WE,TH,FR',
    'FREQ=YEARLY;BYMONTHDAY=15',
    'FREQ=YEARLY;BYDAY=MO',
    'FREQ=YEARLY;INTERVAL=2',
    'FREQ=YEARLY;BYYEARDAY=100',
    'FREQ=YEARLY;BYWEEKNO=20',
    'FREQ=YEARLY;BYEASTER=0',
    'FREQ=HOURLY;BYMINUTE=15',
    'FREQ=HOURLY;BYHOUR=9,10',
    'FREQ=MINUTELY;BYDAY=MO',
    'FREQ=SECONDLY',
    'FREQ=SOMETIMES',
    'BYDAY=MO',
    '',
  ])('does not guess at %s', (rule) => {
    expect(text(rule)).toBeUndefined();
  });

  it('needs a readable start', () => {
    expect(describeRrule({ rule: 'FREQ=DAILY', start: '' })).toBeUndefined();
    expect(describeRrule({ rule: 'FREQ=DAILY', start: 'soon' })).toBeUndefined();
  });
});

describe('triggerSummary of a recurrence rule', () => {
  it('describes the rule with its time zone', () => {
    expect(
      summary({
        rule: 'FREQ=MONTHLY;BYDAY=-1FR',
        start: FRIDAY_6PM,
        timezone: 'Europe/London',
        exdates: ['2026-12-25'],
      }),
    ).toBe('Every month on the last Friday at 18:00, skipping 1 date (Europe/London)');
  });

  it('falls back to a neutral label', () => {
    expect(summary({ rule: 'FREQ=SECONDLY', start: FRIDAY_6PM, timezone: 'Europe/London' })).toBe(
      'Custom recurrence (Europe/London)',
    );
    expect(summary({})).toBe('Custom recurrence');
  });
});
