import { Text, Tooltip } from '@mantine/core';

import type { JobDto } from '../lib/api';
import { useNow } from '../lib/clock';
import { dateTime, dateTimeWithLocal, fromNow } from '../lib/format';
import { isHalted } from '../lib/job-state';
import { HintBadge } from '../lib/status';

const DUE_NOW_MS = 60_000;

export function NextFire({
  at,
  zone,
  dimmed = false,
}: {
  at: string | null;
  zone?: string | undefined;
  dimmed?: boolean;
}) {
  const now = useNow();
  if (at === null) {
    return (
      <Text size="sm" component="span" color="dimmed">
        —
      </Text>
    );
  }
  const lag = now - Date.parse(at);
  const exact = zone === undefined ? dateTime(at) : dateTimeWithLocal(at, zone);
  if (lag > DUE_NOW_MS) {
    return (
      <HintBadge
        label="Overdue"
        color="orange"
        hint={`Was due ${exact} (${fromNow(at, now)}). Check that a worker is running.`}
      />
    );
  }

  return (
    <Tooltip label={exact} withArrow openDelay={300}>
      <Text size="sm" component="span" {...(dimmed && { color: 'dimmed' })}>
        {lag >= 0 ? 'Due now' : fromNow(at, now)}
        <span className="ct-sr-only">, {exact}</span>
      </Text>
    </Tooltip>
  );
}

export function JobNextFire({
  job,
  zone,
}: {
  job: Pick<JobDto, 'enabled' | 'pausedReason' | 'schedule'>;
  zone?: string | undefined;
}) {
  if (isHalted(job)) {
    return (
      <Text size="sm" color="dimmed" component="span">
        — ({job.enabled ? 'paused' : 'disabled'})
      </Text>
    );
  }

  return <NextFire at={job.schedule.nextFireAt} zone={zone} />;
}
