import { Box, Chip, Group, Loader, Select, Stack, Text, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';

import { EnvironmentSelect } from '../../components/EnvironmentSelect';
import { type GroupDto, orpc } from '../../lib/api';
import { useEnvironments } from '../../lib/environments';
import { type JobListFilters, withSelected } from '../../lib/job-filters';

const STATE_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'disabled', label: 'Disabled' },
];

type FilterField = 'environment' | 'state' | 'groupId' | 'tag' | 'failing' | 'slaBreached';

function FilterBox({ children }: { readonly children: ReactNode }) {
  return <Box sx={{ flex: '1 1 140px', minWidth: 0, maxWidth: 220 }}>{children}</Box>;
}

export function JobFilters({
  applied,
  search,
  groups,
  updating,
  showSteps,
  onSearch,
  onChange,
  onShowSteps,
}: {
  readonly applied: JobListFilters;
  readonly search: string;
  readonly groups: readonly GroupDto[];
  readonly updating: boolean;
  readonly showSteps: boolean;
  readonly onSearch: (value: string) => void;
  readonly onChange: (field: FilterField, value: string | true | undefined) => void;
  readonly onShowSteps: (show: boolean) => void;
}) {
  const environments = useEnvironments();
  const tags = useQuery(orpc.jobs.tags.queryOptions({ staleTime: 60_000 }));
  const { environment, state, groupId, tag, failing, late } = applied;
  const groupOptions = withSelected(
    groups.map((group) => ({ value: group.id, label: group.name })),
    groupId,
  );
  const tagOptions = withSelected(
    (tags.data ?? []).map((value) => ({ value, label: value })),
    tag,
  );

  return (
    <Stack spacing="sm">
      <Group spacing="sm" align="flex-end">
        <TextInput
          label="Search"
          placeholder="Search by name"
          icon={<IconSearch size={16} />}
          value={search}
          onChange={(e) => onSearch(e.currentTarget.value)}
          sx={{ flex: '2 1 260px', maxWidth: 360 }}
        />
        <FilterBox>
          <Select
            label="State"
            placeholder="Any state"
            data={STATE_OPTIONS}
            value={state}
            onChange={(next) => onChange('state', next ?? undefined)}
            clearable
          />
        </FilterBox>
        {groupOptions.length > 0 && (
          <FilterBox>
            <Select
              label="Group"
              placeholder="Any group"
              data={groupOptions}
              value={groupId}
              onChange={(next) => onChange('groupId', next ?? undefined)}
              searchable
              clearable
              nothingFound="No group with this name"
            />
          </FilterBox>
        )}
        {tagOptions.length > 0 && (
          <FilterBox>
            <Select
              label="Tag"
              placeholder="Any tag"
              data={tagOptions}
              value={tag}
              onChange={(next) => onChange('tag', next ?? undefined)}
              searchable
              clearable
              nothingFound="No such tag"
            />
          </FilterBox>
        )}
        {((environments.data?.length ?? 0) > 0 || environment !== null) && (
          <FilterBox>
            <EnvironmentSelect
              label="Environment"
              placeholder="Any environment"
              value={environment}
              onChange={(next) => onChange('environment', next ?? undefined)}
            />
          </FilterBox>
        )}
      </Group>
      <Group spacing={6}>
        <Chip
          size="sm"
          checked={failing}
          onChange={(next) => onChange('failing', next || undefined)}
        >
          Failing
        </Chip>
        <Chip
          size="sm"
          checked={late}
          onChange={(next) => onChange('slaBreached', next || undefined)}
        >
          Late only
        </Chip>
        <Chip size="sm" checked={showSteps} onChange={onShowSteps}>
          Show workflow steps
        </Chip>
        {updating && <Loader size="xs" aria-label="Updating jobs" />}
      </Group>
      {environment !== null && (
        <Text size="xs" color="dimmed">
          Shows jobs that set this environment themselves. Jobs that inherit it from their group are
          not included.
        </Text>
      )}
    </Stack>
  );
}
