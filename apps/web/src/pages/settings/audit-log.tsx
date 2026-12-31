import {
  AuditAction,
  AuditActorKind,
  AuditOutcomeStatus,
  AuditResourceType,
} from '@cloud-trigger/core';
import {
  ActionIcon,
  Anchor,
  Badge,
  Button,
  CloseButton,
  Code,
  Group,
  Pagination,
  SegmentedControl,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
  UnstyledButton,
} from '@mantine/core';
import { type LogicalFilter, getDefaultFilter, useTable } from '@refinedev/core';
import { List } from '@refinedev/mantine';
import { IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import { Fragment, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { z } from 'zod';

import { PageHeading, pageBreadcrumb } from '../../components/page-chrome';
import { LoadError, PageLoader } from '../../components/PageState';
import { TableScroll } from '../../components/TableScroll';
import type { AuditEntryDto } from '../../lib/api';
import {
  ACTION_OPTIONS,
  ACTOR_KIND_OPTIONS,
  RESOURCE_LABEL,
  actionLabel,
  actorKindLabel,
  formatValue,
  resourcePath,
  resourceTitle,
} from '../../lib/audit';
import { dateTime, endOfInputMinute, fromInputDateTime, toInputDateTime } from '../../lib/format';

const COLUMNS = 6;
const ANY_OUTCOME = 'any';

const OUTCOME: Record<AuditEntryDto['outcome']['status'], { label: string; color: string }> = {
  succeeded: { label: 'Succeeded', color: 'teal' },
  denied: { label: 'Denied', color: 'orange' },
  failed: { label: 'Failed', color: 'red' },
};
const OUTCOME_OPTIONS = [
  { value: ANY_OUTCOME, label: 'All' },
  ...AuditOutcomeStatus.options.map((value) => ({ value, label: OUTCOME[value].label })),
];

const SOURCE_LABEL: Record<AuditEntryDto['origin']['source'], string> = {
  api: 'UI or API',
  mcp: 'MCP',
  engine: 'Engine',
  cli: 'Command line',
};

const TextValue = z.coerce.string().min(1).nullable().catch(null);
const FILTERS = {
  actorKind: AuditActorKind.nullable().catch(null),
  actorId: TextValue,
  action: AuditAction.nullable().catch(null),
  resourceType: AuditResourceType.nullable().catch(null),
  resourceId: TextValue,
  outcome: AuditOutcomeStatus.nullable().catch(null),
  from: z.iso.datetime({ offset: true }).nullable().catch(null),
  to: z.iso.datetime({ offset: true }).nullable().catch(null),
};
type FilterField = keyof typeof FILTERS;
type ApplyFilters = (next: Partial<Record<FilterField, string | null>>) => void;

function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <Badge
      size="lg"
      radius="sm"
      variant="outline"
      color="gray"
      styles={{ root: { textTransform: 'none', fontWeight: 500 } }}
      rightSection={
        <CloseButton size="xs" aria-label={`Stop filtering by ${label}`} onClick={onClear} />
      }
    >
      {label}
    </Badge>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  return value === null ? null : (
    <Group spacing={6} noWrap align="baseline">
      <Text size="xs" color="dimmed">
        {label}
      </Text>
      <Text size="xs" ff="monospace" sx={{ overflowWrap: 'anywhere' }}>
        {value}
      </Text>
    </Group>
  );
}

function ChangedValue({
  change,
  side,
}: {
  change: AuditEntryDto['changes'][number];
  side: 'before' | 'after';
}) {
  return change[side] === undefined ? (
    <Text size="xs" color="dimmed">
      —
    </Text>
  ) : (
    <Code style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      {formatValue(change[side])}
    </Code>
  );
}

function Changes({ entry }: { entry: AuditEntryDto }) {
  return (
    <Stack spacing={4}>
      <Table className="ct-table" verticalSpacing={4} style={{ tableLayout: 'fixed' }}>
        <thead>
          <tr>
            <th style={{ width: '30%' }}>Field</th>
            <th>Before</th>
            <th>After</th>
          </tr>
        </thead>
        <tbody>
          {entry.changes.map((change, index) => (
            <tr key={`${index}:${change.path}`}>
              <td style={{ overflowWrap: 'anywhere', verticalAlign: 'top' }}>
                <Text size="xs" ff="monospace">
                  {change.path}
                </Text>
              </td>
              <td style={{ verticalAlign: 'top' }}>
                <ChangedValue change={change} side="before" />
              </td>
              <td style={{ verticalAlign: 'top' }}>
                <ChangedValue change={change} side="after" />
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
      {entry.changes.some((change) => change.before === '***' && change.after === '***') && (
        <Text size="xs" color="dimmed">
          A row with *** on both sides is a secret that changed. Its value is never stored.
        </Text>
      )}
      {entry.changesTruncated && (
        <Text size="xs" color="dimmed">
          The change was too large to keep in full.
        </Text>
      )}
    </Stack>
  );
}

function EntryDetails({ entry }: { entry: AuditEntryDto }) {
  const { outcome, origin } = entry;

  return (
    <Stack spacing="sm" py="xs">
      {outcome.status !== 'succeeded' && (
        <Text size="sm">
          {outcome.message} <Code>{outcome.code}</Code>
          {outcome.paths.length > 0 && ` in ${outcome.paths.join(', ')}`}
        </Text>
      )}
      {entry.changes.length > 0 && <Changes entry={entry} />}
      {Object.keys(entry.details).length > 0 && (
        <Code block style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {formatValue(entry.details)}
        </Code>
      )}
      <Group spacing="lg">
        <Fact label="Action" value={entry.action} />
        <Fact label="Through" value={SOURCE_LABEL[origin.source]} />
        <Fact label="Address" value={origin.ip} />
        <Fact label="Client" value={origin.userAgent} />
        <Fact label="Request" value={origin.requestId} />
        <Fact label="Resource id" value={entry.resource.id} />
      </Group>
    </Stack>
  );
}

function EntryRow({ entry, applyFilters }: { entry: AuditEntryDto; applyFilters: ApplyFilters }) {
  const [open, setOpen] = useState(false);
  const { actor, resource, outcome } = entry;
  const label = actionLabel(entry.action);
  const title = resourceTitle(resource);
  const path = resourcePath(entry);

  return (
    <Fragment>
      <tr>
        <td style={{ width: 44 }}>
          <ActionIcon
            aria-label={`${open ? 'Hide' : 'Show'} details of ${label}`}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
          </ActionIcon>
        </td>
        <td className="ct-pin">
          <Text size="sm">{label}</Text>
        </td>
        <td style={{ whiteSpace: 'nowrap' }}>
          <Text size="sm">{dateTime(entry.at)}</Text>
        </td>
        <td>
          <UnstyledButton
            title="Show only entries by this actor"
            onClick={() => applyFilters({ actorKind: actor.kind, actorId: actor.id })}
          >
            <Text size="sm" weight={500} sx={{ overflowWrap: 'anywhere' }}>
              {actor.name}
            </Text>
            <Text size="xs" color="dimmed">
              {actorKindLabel(actor.kind)}
            </Text>
          </UnstyledButton>
        </td>
        <td style={{ maxWidth: 320 }}>
          {path !== undefined && title !== undefined ? (
            <Anchor component={Link} to={path} size="sm" sx={{ overflowWrap: 'anywhere' }}>
              {title}
            </Anchor>
          ) : (
            <Text size="sm" sx={{ overflowWrap: 'anywhere' }}>
              {title ?? '—'}
            </Text>
          )}
          {resource.id === null ? (
            <Text size="xs" color="dimmed">
              {RESOURCE_LABEL[resource.type]}
            </Text>
          ) : (
            <UnstyledButton
              title="Show only entries about this resource"
              onClick={() => applyFilters({ resourceType: resource.type, resourceId: resource.id })}
              sx={{ display: 'block' }}
            >
              <Text size="xs" color="dimmed">
                {RESOURCE_LABEL[resource.type]} · show history
              </Text>
            </UnstyledButton>
          )}
        </td>
        <td>
          <Badge size="sm" variant="dot" color={OUTCOME[outcome.status].color}>
            {OUTCOME[outcome.status].label}
          </Badge>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={COLUMNS}>
            <EntryDetails entry={entry} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

export function AuditLogPage() {
  const { tableQuery, currentPage, setCurrentPage, pageCount, setFilters, filters } =
    useTable<AuditEntryDto>({ resource: 'audit-log', pagination: { pageSize: 50 } });
  const value = (field: FilterField): unknown => getDefaultFilter(field, filters) ?? null;
  const actorKind = FILTERS.actorKind.parse(value('actorKind'));
  const actorId = actorKind && FILTERS.actorId.parse(value('actorId'));
  const action = FILTERS.action.parse(value('action'));
  const resourceType = FILTERS.resourceType.parse(value('resourceType'));
  const resourceId = resourceType && FILTERS.resourceId.parse(value('resourceId'));
  const outcome = FILTERS.outcome.parse(value('outcome'));
  const from = FILTERS.from.parse(value('from'));
  const to = FILTERS.to.parse(value('to'));
  const entries = tableQuery.data?.data ?? [];

  const applyFilters: ApplyFilters = (next) => {
    setFilters(
      Object.entries(next).map(([field, selected]): LogicalFilter => ({
        field,
        operator: 'eq',
        value: selected ?? undefined,
      })),
      'merge',
    );
    setCurrentPage(1);
  };
  const clearFilters = () => {
    setFilters([], 'replace');
    setCurrentPage(1);
  };
  const { search } = useLocation();
  useEffect(() => {
    if (search === '') {
      setFilters([], 'replace');
      setCurrentPage(1);
    }
  }, [search, setFilters, setCurrentPage]);
  const filtered = [actorKind, action, resourceType, outcome, from, to].some(
    (selected) => selected !== null,
  );
  const actorName = entries.find((entry) => entry.actor.id === actorId)?.actor.name ?? actorId;
  const shownResource = entries.find((entry) => entry.resource.id === resourceId)?.resource;

  return (
    <List title={<PageHeading>Audit log</PageHeading>} breadcrumb={pageBreadcrumb}>
      <Stack spacing="md">
        <Text size="sm" color="dimmed">
          Who changed what, including refused attempts, failed sign-ins and changes Cloud Trigger
          made on its own. Entries cannot be edited or deleted here.
        </Text>
        <Group align="flex-end" spacing="sm">
          <Select
            label="Action"
            placeholder="Any action"
            data={ACTION_OPTIONS}
            value={action}
            onChange={(next) => applyFilters({ action: next })}
            searchable
            clearable
            w={230}
          />
          <Select
            label="Made by"
            placeholder="Anyone"
            data={ACTOR_KIND_OPTIONS}
            value={actorKind}
            onChange={(next) => applyFilters({ actorKind: next, actorId: null })}
            clearable
            w={160}
          />
          <TextInput
            type="datetime-local"
            label="From"
            value={toInputDateTime(from)}
            onChange={(e) =>
              applyFilters({ from: fromInputDateTime(e.currentTarget.value) ?? null })
            }
          />
          <TextInput
            type="datetime-local"
            label="To"
            value={toInputDateTime(to)}
            onChange={(e) => applyFilters({ to: endOfInputMinute(e.currentTarget.value) ?? null })}
          />
          <SegmentedControl
            aria-label="Result"
            data={OUTCOME_OPTIONS}
            value={outcome ?? ANY_OUTCOME}
            onChange={(next) => applyFilters({ outcome: next === ANY_OUTCOME ? null : next })}
          />
        </Group>
        {filtered && (
          <Group spacing="sm">
            {actorId !== null && (
              <FilterChip
                label={`Made by: ${actorName ?? ''}`}
                onClear={() => applyFilters({ actorId: null, actorKind: null })}
              />
            )}
            {resourceId !== null && resourceType !== null && (
              <FilterChip
                label={`${RESOURCE_LABEL[resourceType]}: ${(shownResource && resourceTitle(shownResource)) ?? resourceId}`}
                onClear={() => applyFilters({ resourceId: null, resourceType: null })}
              />
            )}
            <Button variant="subtle" size="xs" onClick={clearFilters}>
              Clear filters
            </Button>
          </Group>
        )}
        {tableQuery.isError ? (
          <LoadError
            error={tableQuery.error}
            what="the audit log"
            onRetry={() => void tableQuery.refetch()}
          />
        ) : tableQuery.isLoading ? (
          <PageLoader label="Loading the audit log…" />
        ) : (
          <TableScroll label="Audit log">
            <Table verticalSpacing="xs" className="ct-table" miw={860}>
              <thead>
                <tr>
                  <th>
                    <span className="ct-sr-only">Details</span>
                  </th>
                  <th className="ct-pin">Action</th>
                  <th>When</th>
                  <th>Who</th>
                  <th>Resource</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <EntryRow key={entry.id} entry={entry} applyFilters={applyFilters} />
                ))}
              </tbody>
            </Table>
            {tableQuery.isSuccess && entries.length === 0 && (
              <Text color="dimmed" p="lg" align="center">
                {filtered ? 'No entries match these filters.' : 'Nothing has been recorded yet.'}
              </Text>
            )}
          </TableScroll>
        )}
        {pageCount > 1 && (
          <Pagination
            page={currentPage}
            total={pageCount}
            onChange={setCurrentPage}
            position="right"
          />
        )}
      </Stack>
    </List>
  );
}
