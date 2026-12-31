import { dateTime, dateTimeWithLocal } from './format';

const SERVER_CLOCK = /(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}) UTC/g;

const inSentence = (iso: string, zone: string | undefined): string => {
  if (zone === undefined) {
    return dateTime(iso);
  }
  const [jobTime = '', localTime] = dateTimeWithLocal(iso, zone).split(' · ');

  return localTime === undefined ? jobTime : `${jobTime} (${localTime})`;
};

export const localizeNarrative = (line: string, zone?: string): string =>
  line.replace(SERVER_CLOCK, (_match, day: string, time: string) =>
    inSentence(`${day}T${time}Z`, zone),
  );
