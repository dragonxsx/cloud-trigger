import { Code, Stack, Text, Title } from '@mantine/core';

export function WebhookPanel({ id, starts }: { id: string; starts: string }) {
  const url = `${window.location.origin}/hooks/${id}/<token>`;

  return (
    <Stack className="ct-panel" p="lg" spacing="xs">
      <Title order={2} size="h5">
        Webhook endpoint
      </Title>
      <Text size="sm" color="dimmed">
        POST to this address to start {starts}. Replace &lt;token&gt; with the token from the
        trigger settings; it is never shown again here. Send an Idempotency-Key header to make
        retries safe.
      </Text>
      <Code block className="ct-mono">
        {`curl -X POST '${url}' \\\n  -H 'content-type: application/json' \\\n  -H 'idempotency-key: <unique id>' \\\n  -d '{"hello":"world"}'`}
      </Code>
    </Stack>
  );
}
