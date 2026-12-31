import { Text, type TextProps, Tooltip } from '@mantine/core';

import { useNow } from '../lib/clock';
import { dateTime, fromNow, timeAgo } from '../lib/format';

export function TimeAgo({ at, size = 'sm', ...text }: { at: string | null } & TextProps) {
  const now = useNow();

  return (
    <Tooltip label={dateTime(at)} disabled={at === null} withArrow openDelay={300}>
      <Text size={size} component="span" {...text}>
        {at === null ? fromNow(null) : timeAgo(at, now)}
        {at !== null && <span className="ct-sr-only">, {dateTime(at)}</span>}
      </Text>
    </Tooltip>
  );
}
