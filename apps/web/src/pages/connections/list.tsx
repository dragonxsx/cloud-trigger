import { Anchor, Badge, Code, Group, Pagination, Stack, Table, Text } from '@mantine/core';
import { useNavigation, useTable } from '@refinedev/core';
import { List } from '@refinedev/mantine';
import { Link } from 'react-router';

import { CreateButton, EditButton } from '../../components/nav-buttons';
import { PageHeading, pageBreadcrumb } from '../../components/page-chrome';
import { LoadError } from '../../components/PageState';
import { TableScroll } from '../../components/TableScroll';
import type { ConnectionDto } from '../../lib/api';
import { connectionAddress } from './summary';

export function ConnectionList() {
  const { tableQuery, currentPage, setCurrentPage, pageCount } = useTable<ConnectionDto>({
    resource: 'connections',
    pagination: { pageSize: 50 },
  });
  const connections = tableQuery.data?.data ?? [];
  const { showUrl } = useNavigation();

  return (
    <List
      title={<PageHeading>Connections</PageHeading>}
      breadcrumb={pageBreadcrumb}
      headerButtons={<CreateButton resource="connections" />}
    >
      <Stack spacing="md">
        {tableQuery.isError ? (
          <LoadError
            error={tableQuery.error}
            what="connections"
            onRetry={() => void tableQuery.refetch()}
          />
        ) : connections.length === 0 && !tableQuery.isLoading ? (
          <Text color="dimmed" p="lg" align="center">
            No connections yet. A connection keeps an API&apos;s address and credentials in one
            place, with named endpoints that jobs pick.
          </Text>
        ) : (
          <TableScroll label="Connections">
            <Table highlightOnHover verticalSpacing="xs" className="ct-table" miw={720}>
              <thead>
                <tr>
                  <th className="ct-pin ct-pin-name">Connection</th>
                  <th>Type</th>
                  <th>Address</th>
                  <th style={{ textAlign: 'right' }}>Endpoints</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {connections.map((connection) => (
                  <tr key={connection.key}>
                    <td className="ct-pin ct-pin-name">
                      <Anchor
                        component={Link}
                        to={showUrl('connections', connection.key)}
                        size="sm"
                        weight={600}
                      >
                        {connection.name || connection.key}
                      </Anchor>
                      {connection.name && (
                        <Text size="xs" color="dimmed" ff="monospace">
                          {connection.key}
                        </Text>
                      )}
                    </td>
                    <td>
                      <Badge variant="outline" radius="sm">
                        {connection.type}
                      </Badge>
                    </td>
                    <td style={{ maxWidth: 360 }}>
                      <Code>{connectionAddress(connection)}</Code>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <Text size="sm">{connection.endpoints.length}</Text>
                    </td>
                    <td>
                      <Group position="right">
                        <EditButton
                          resource="connections"
                          recordItemId={connection.key}
                          compact
                          variant="subtle"
                          aria-label={`Edit ${connection.name || connection.key}`}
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
