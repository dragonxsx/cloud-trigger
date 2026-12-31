import { Badge, Stack, Table, Text, Tooltip } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';

import { type ApiClient, type RunDto, orpc } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { dateTime, fromNow } from '../lib/format';
import { TableScroll } from './TableScroll';

type DeliveryDto = Awaited<ReturnType<ApiClient['runs']['notifications']>>[number];

const STATE_LABEL: Record<DeliveryDto['status'], string> = {
  pending: 'Queued',
  sending: 'Sending',
  delivered: 'Delivered',
  failed: 'Gave up',
};

const EVENT_LABEL: Record<DeliveryDto['event'], string> = {
  success: 'Succeeded',
  failure: 'Attempt failed',
  permanent_failure: 'Failed',
  late: 'Late',
};

export function RunNotifications({ run }: { run: RunDto }) {
  const input = { id: run.id };
  const deliveries = useQuery(
    orpc.runs.notifications.queryOptions({
      input,
      queryKey: [...orpc.runs.notifications.queryKey({ input }), run.updatedAt],
      refetchInterval: (q) =>
        q.state.data?.some((d) => d.status === 'pending' || d.status === 'sending') ? 3_000 : false,
    }),
  );
  const rows = deliveries.data ?? [];

  return (
    <Stack className="ct-panel" p="lg" spacing="md">
      <Text weight={600}>Notifications</Text>
      {deliveries.isError ? (
        <Text size="sm" color="red">
          Couldn't load notifications: {errorMessage(deliveries.error)}
        </Text>
      ) : rows.length === 0 ? (
        <Text size="sm" color="dimmed">
          {deliveries.isLoading ? 'Loading…' : 'No notifications were sent for this run.'}
        </Text>
      ) : (
        <TableScroll label="Notifications">
          <Table className="ct-table" fontSize="sm" verticalSpacing="xs" miw={560}>
            <thead>
              <tr>
                <th className="ct-pin">Event</th>
                <th>Channel</th>
                <th>Delivery</th>
                <th>Attempts</th>
                <th>Last error</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td className="ct-pin">{EVENT_LABEL[d.event]}</td>
                  <td className="ct-mono">{d.notifier.type}</td>
                  <td>
                    <Badge variant="outline" color="gray" radius="sm">
                      {STATE_LABEL[d.status]}
                    </Badge>
                    <Tooltip
                      label={dateTime(d.deliveredAt ?? d.updatedAt)}
                      withArrow
                      openDelay={300}
                    >
                      <Text size="xs" color="dimmed">
                        {fromNow(d.deliveredAt ?? d.updatedAt)}
                        <span className="ct-sr-only">
                          , {dateTime(d.deliveredAt ?? d.updatedAt)}
                        </span>
                      </Text>
                    </Tooltip>
                  </td>
                  <td>{d.attempts}</td>
                  <td>
                    <Text size="sm" color="dimmed" lineClamp={2}>
                      {d.lastError ?? '—'}
                    </Text>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </TableScroll>
      )}
    </Stack>
  );
}
