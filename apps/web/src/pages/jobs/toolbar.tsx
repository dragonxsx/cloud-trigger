import { Button, Group, Menu, useMantineTheme } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { CanAccess } from '@refinedev/core';
import { IconCalendarShare, IconDots, IconDownload, IconUpload } from '@tabler/icons-react';
import { type ReactNode, useState } from 'react';

import { JobImportModal, useJobExport } from '../../components/JobImportModal';
import { CreateButton } from '../../components/nav-buttons';
import { useCalendarLink } from '../../components/ShareButtons';

interface ToolbarAction {
  readonly label: string;
  readonly icon: ReactNode;
  readonly permission?: string;
  readonly pending: boolean;
  readonly run: () => void;
}

function Permitted({
  permission,
  children,
}: {
  readonly permission: string | undefined;
  readonly children: ReactNode;
}) {
  return permission === undefined ? (
    <>{children}</>
  ) : (
    <CanAccess resource="jobs" action={permission}>
      {children}
    </CanAccess>
  );
}

function ActionButtons({ actions }: { readonly actions: readonly ToolbarAction[] }) {
  return (
    <>
      {actions.map(({ label, icon, permission, pending, run }) => (
        <Permitted key={label} permission={permission}>
          <Button variant="default" leftIcon={icon} loading={pending} onClick={run}>
            {label}
          </Button>
        </Permitted>
      ))}
    </>
  );
}

function ActionMenu({ actions }: { readonly actions: readonly ToolbarAction[] }) {
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <Button
          variant="default"
          leftIcon={<IconDots size={16} aria-hidden />}
          loading={actions.some((action) => action.pending)}
        >
          More
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        {actions.map(({ label, icon, permission, run }) => (
          <Permitted key={label} permission={permission}>
            <Menu.Item icon={icon} onClick={run}>
              {label}
            </Menu.Item>
          </Permitted>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}

export function JobToolbar() {
  const theme = useMantineTheme();
  const compact = useMediaQuery(`(max-width: ${String(theme.breakpoints.sm - 1)}px)`, false, {
    getInitialValueInEffect: false,
  });
  const [importing, setImporting] = useState(false);
  const calendar = useCalendarLink();
  const exporting = useJobExport();
  const actions: readonly ToolbarAction[] = [
    {
      label: 'Subscribe in calendar',
      icon: <IconCalendarShare size={16} aria-hidden />,
      pending: calendar.isPending,
      run: () => calendar.mutate(),
    },
    {
      label: 'Export YAML',
      icon: <IconDownload size={16} aria-hidden />,
      permission: 'export',
      pending: exporting.isPending,
      run: () => exporting.mutate(),
    },
    {
      label: 'Import YAML',
      icon: <IconUpload size={16} aria-hidden />,
      permission: 'import',
      pending: false,
      run: () => setImporting(true),
    },
  ];

  return (
    <Group spacing="xs">
      {compact ? <ActionMenu actions={actions} /> : <ActionButtons actions={actions} />}
      <CreateButton resource="jobs" />
      <JobImportModal opened={importing} onClose={() => setImporting(false)} />
    </Group>
  );
}
