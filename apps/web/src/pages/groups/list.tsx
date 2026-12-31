import { Group, Pagination, Stack, Table, Text } from '@mantine/core';
import { useTable } from '@refinedev/core';
import { List } from '@refinedev/mantine';

import { GroupChip } from '../../components/GroupChip';
import { CreateButton, EditButton } from '../../components/nav-buttons';
import { PageHeading, pageBreadcrumb } from '../../components/page-chrome';
import { LoadError } from '../../components/PageState';
import { TableScroll } from '../../components/TableScroll';
import type { GroupDto } from '../../lib/api';

export const rateLimitSummary = (group: Pick<GroupDto, 'rateLimit'>): string => {
  const limit = group.rateLimit;
  if (!limit) {
    return 'Unlimited';
  }
  const parts = [
    limit.perSecond !== undefined ? `${limit.perSecond}/s` : undefined,
    limit.maxConcurrent !== undefined ? `${limit.maxConcurrent} at once` : undefined,
  ];

  return parts.filter((p) => p !== undefined).join(', ');
};

export function GroupList() {
  const { tableQuery, currentPage, setCurrentPage, pageCount } = useTable<GroupDto>({
    resource: 'groups',
    pagination: { pageSize: 50 },
  });
  const groups = tableQuery.data?.data ?? [];

  return (
    <List
      title={<PageHeading>Groups</PageHeading>}
      breadcrumb={pageBreadcrumb}
      headerButtons={<CreateButton resource="groups" />}
    >
      <Stack spacing="md">
        {tableQuery.isError ? (
          <LoadError
            error={tableQuery.error}
            what="groups"
            onRetry={() => void tableQuery.refetch()}
          />
        ) : groups.length === 0 && !tableQuery.isLoading ? (
          <Text color="dimmed" p="lg" align="center">
            No groups yet. Groups share default policies, notifications and rate limits across jobs.
          </Text>
        ) : (
          <TableScroll label="Groups">
            <Table highlightOnHover verticalSpacing="xs" className="ct-table" miw={720}>
              <thead>
                <tr>
                  <th className="ct-pin ct-pin-name">Group</th>
                  <th>Description</th>
                  <th>Rate limit</th>
                  <th style={{ textAlign: 'right' }}>Default notifications</th>
                  <th>
                    <span className="ct-sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <tr key={group.id}>
                    <td className="ct-pin ct-pin-name">
                      <GroupChip group={group} />
                    </td>
                    <td style={{ maxWidth: 360 }}>
                      <Text size="sm" color="dimmed" lineClamp={1}>
                        {group.description || '—'}
                      </Text>
                    </td>
                    <td>
                      <Text size="sm">{rateLimitSummary(group)}</Text>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <Text size="sm">{group.defaultNotifications.length}</Text>
                    </td>
                    <td>
                      <Group position="right">
                        <EditButton
                          resource="groups"
                          recordItemId={group.id}
                          compact
                          variant="subtle"
                          aria-label={`Edit ${group.name}`}
                        />
                      </Group>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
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
