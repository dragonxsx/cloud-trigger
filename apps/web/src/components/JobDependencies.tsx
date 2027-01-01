import { Anchor, Group, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { CanAccess } from '@refinedev/core';
import { IconArrowDownRight, IconArrowUpRight } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';

import { type ApiClient, type JobDto, orpc } from '../lib/api';

type Dependencies = Awaited<ReturnType<ApiClient['jobs']['dependencies']>>;

interface Automation {
  readonly id: string;
  readonly name: string;
  readonly to: string;
  readonly note: string;
}

const automations = (
  jobs: Dependencies['upstream'] = [],
  workflows: Dependencies['upstreamWorkflows'] = [],
): Automation[] => [
  ...jobs.map((job) => ({
    id: job.id,
    name: job.name,
    to: `/jobs/show/${job.id}`,
    note: !job.enabled ? ' (disabled)' : job.pausedReason !== null ? ' (paused)' : '',
  })),
  ...workflows.map((workflow) => ({
    id: workflow.id,
    name: workflow.name,
    to: `/workflows/show/${workflow.id}`,
    note: workflow.enabled ? ' (workflow)' : ' (workflow, disabled)',
  })),
];

function AutomationLinks({ items, empty }: { items: readonly Automation[]; empty: string }) {
  if (items.length === 0) {
    return (
      <Text size="sm" color="dimmed">
        {empty}
      </Text>
    );
  }

  return (
    <Stack spacing={4}>
      {items.map(({ id, name, to, note }) => (
        <Anchor key={id} component={Link} to={to} size="sm">
          {name}
          {note}
        </Anchor>
      ))}
    </Stack>
  );
}

export function JobDependencies({ job }: { job: JobDto }) {
  const input = { id: job.id };
  const deps = useQuery(
    orpc.jobs.dependencies.queryOptions({
      input,
      queryKey: [...orpc.jobs.dependencies.queryKey({ input }), job.version],
    }),
  );
  const upstream = automations(deps.data?.upstream, deps.data?.upstreamWorkflows);
  const downstream = automations(deps.data?.downstream, deps.data?.downstreamWorkflows);
  if (upstream.length === 0 && downstream.length === 0) {
    return null;
  }

  return (
    <Stack className="ct-panel" p="lg" spacing="md">
      <SimpleGrid cols={2} breakpoints={[{ maxWidth: 'sm', cols: 1 }]}>
        <Stack spacing="xs">
          <Group spacing={6}>
            <IconArrowUpRight size={16} aria-hidden />
            <Title order={2} size="h5">
              Runs after
            </Title>
          </Group>
          <AutomationLinks items={upstream} empty="Nothing; this job runs on its own schedule." />
        </Stack>
        <Stack spacing="xs">
          <Group spacing={6}>
            <IconArrowDownRight size={16} aria-hidden />
            <Title order={2} size="h5">
              Starts next
            </Title>
          </Group>
          <AutomationLinks items={downstream} empty="Nothing runs after this job." />
        </Stack>
      </SimpleGrid>
      {(deps.data?.downstream.length ?? 0) > 0 &&
        job.workflowId === null &&
        job.heldBy.length === 0 && (
          <CanAccess resource="workflows" action="create">
            <Text size="sm">
              <Anchor component={Link} to={`/workflows/create?fromJob=${job.id}&chain=1`}>
                Open as a workflow
              </Anchor>{' '}
              to see this chain as one graph, and add branches or approvals.
            </Text>
          </CanAccess>
        )}
    </Stack>
  );
}
