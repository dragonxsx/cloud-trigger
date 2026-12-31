import { assertNever } from '@cloud-trigger/core';
import * as rruleModule from 'rrule';
import { z } from 'zod';

type RRuleClass = typeof rruleModule.RRule;

const loadRRule = (ns: {
  readonly RRule?: RRuleClass;
  readonly default?: { readonly RRule: RRuleClass };
}): RRuleClass => {
  const rrule = ns.RRule ?? ns.default?.RRule;
  if (!rrule) {
    throw new Error('The rrule package did not load');
  }

  return rrule;
};

const RRule = loadRRule(rruleModule);

const DAYS = [RRule.MO, RRule.TU, RRule.WE, RRule.TH, RRule.FR, RRule.SA, RRule.SU];
const WORKDAYS = [0, 1, 2, 3, 4];
const PLAIN_PARTS = new Set(['freq', 'interval', 'count', 'until', 'wkst', 'bysecond']);
const MAX_TIMES = 3;

const NumberList = z
  .array(z.number())
  .nullish()
  .transform((list) => list ?? []);
const RuleParts = z.object({
  isPlain: z.boolean(),
  freq: z.enum(['YEARLY', 'MONTHLY', 'WEEKLY', 'DAILY', 'HOURLY', 'MINUTELY']),
  interval: z.number().min(1),
  count: z.number().nullish(),
  until: z.date().nullish(),
  byeaster: z.number().nullish(),
  bysetpos: NumberList,
  byweekno: NumberList,
  byyearday: NumberList,
  bymonth: NumberList,
  bymonthday: NumberList,
  bynmonthday: NumberList,
  byweekday: NumberList,
  bynweekday: z
    .array(z.tuple([z.number(), z.number()]))
    .nullish()
    .transform((list) => list ?? []),
  byhour: NumberList,
  byminute: NumberList,
  bysecond: NumberList,
});
type RuleParts = z.output<typeof RuleParts>;

export interface RecurrenceRule {
  readonly rule: string;
  readonly start: string;
  readonly exdates?: readonly string[] | undefined;
}

const readParts = ({ rule, start }: RecurrenceRule): RuleParts | undefined => {
  try {
    const parsed = RRule.parseString(rule.trim().replace(/^RRULE:/i, ''));
    const dtstart = new Date(`${start.length === 16 ? `${start}:00` : start}Z`);

    if (parsed.freq === undefined || Number.isNaN(dtstart.getTime())) {
      return undefined;
    }
    const { options } = new RRule({ ...parsed, dtstart });

    return RuleParts.safeParse({
      ...options,
      freq: RRule.FREQUENCIES[options.freq],
      isPlain: Object.keys(parsed).every((part) => PLAIN_PARTS.has(part)),
    }).data;
  } catch {
    return undefined;
  }
};

const hasUnsupportedPart = (parts: RuleParts): boolean =>
  (parts.byeaster ?? null) !== null ||
  parts.bysetpos.length > 0 ||
  parts.byweekno.length > 0 ||
  parts.byyearday.length > 0 ||
  parts.bysecond.some((second) => second !== 0);

const isDescribable = (parts: RuleParts): boolean => {
  const { freq, interval, bymonth, byweekday, bynweekday } = parts;
  const monthDays = parts.bymonthday.length + parts.bynmonthday.length;
  const ordinalDays = new Set(bynweekday.map(([day]) => day));
  const hasMonthDaysOnly = monthDays > 0 && byweekday.length === 0 && bynweekday.length === 0;
  const hasOrdinalDaysOnly =
    monthDays === 0 &&
    byweekday.length === 0 &&
    bynweekday.length > 0 &&
    !WORKDAYS.every((day) => ordinalDays.has(day));

  switch (freq) {
    case 'MINUTELY':
    case 'HOURLY':
      return parts.isPlain;
    case 'DAILY':
      return (
        monthDays === 0 && (byweekday.length === 0 || (interval === 1 && bymonth.length === 0))
      );
    case 'WEEKLY':
      return (
        monthDays === 0 &&
        bymonth.length === 0 &&
        (interval === 1 || new Set(byweekday).size < DAYS.length)
      );
    case 'MONTHLY':
      return (interval === 1 || bymonth.length === 0) && (hasMonthDaysOnly || hasOrdinalDaysOnly);
    case 'YEARLY':
      return interval === 1 && bymonth.length > 0 && (hasMonthDaysOnly || hasOrdinalDaysOnly);
    default:
      return assertNever(freq);
  }
};

const weekdaysOf = ({ byweekday, bynweekday }: RuleParts) =>
  DAYS.flatMap((day, index) => [
    ...(byweekday.includes(index) ? [day] : []),
    ...bynweekday.flatMap(([ordinalDay, n]) => (ordinalDay === index ? [day.nth(n)] : [])),
  ]);

const describeDays = (parts: RuleParts): string => {
  const weekdays = weekdaysOf(parts);
  const monthDays = [...parts.bymonthday, ...parts.bynmonthday];
  const firesOnWeekdays = parts.freq === 'DAILY' && weekdays.length > 0;
  const text = new RRule({
    freq: RRule[firesOnWeekdays ? 'WEEKLY' : parts.freq],
    interval: parts.interval,
    ...(parts.bymonth.length > 0 && { bymonth: parts.bymonth }),
    ...(monthDays.length > 0 && { bymonthday: monthDays }),
    ...(weekdays.length > 0 && { byweekday: weekdays }),
  }).toText();

  return parts.bynmonthday.length > 0 ? `${text} day` : text;
};

const twoDigits = (value: number): string => String(value).padStart(2, '0');

const inWords = (items: readonly string[]): string =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}` : items.join('');

const timesOf = ({ byhour, byminute }: RuleParts): readonly string[] =>
  [
    ...new Set(
      byhour.flatMap((hour) => byminute.map((minute) => `${twoDigits(hour)}:${twoDigits(minute)}`)),
    ),
  ].toSorted();

const untilDate = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });

const describeEnd = ({ count, until }: RuleParts): string =>
  [
    ...(until ? [`, until ${untilDate.format(until)}`] : []),
    ...(count ? [`, ${String(count)} ${count === 1 ? 'time' : 'times'}`] : []),
  ].join('');

const describeSkips = (exdates: readonly string[]): string =>
  exdates.length === 0
    ? ''
    : `, skipping ${String(exdates.length)} ${exdates.length === 1 ? 'date' : 'dates'}`;

export function describeRrule(recurrence: RecurrenceRule): string | undefined {
  const parts = readParts(recurrence);
  if (!parts || hasUnsupportedPart(parts) || !isDescribable(parts)) {
    return undefined;
  }
  const times = timesOf(parts);
  if (times.length > MAX_TIMES) {
    return undefined;
  }
  const days = describeDays(parts);
  const at = times.length > 0 ? ` at ${inWords(times)}` : '';

  return `${days.charAt(0).toUpperCase()}${days.slice(1)}${at}${describeEnd(parts)}${describeSkips(recurrence.exdates ?? [])}`;
}
