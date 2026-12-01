import { ActionIcon, Box, Group, Text, Title, Tooltip } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import type { ReactNode } from 'react';

export function GraphInspectorLayout({
  graph,
  panel,
  label,
}: {
  graph: ReactNode;
  panel: ReactNode | null;
  label: string;
}) {
  return (
    <Box
      sx={(theme) => ({
        display: 'grid',
        gap: theme.spacing.md,
        gridTemplateColumns: panel === null ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) 360px',
        alignItems: 'start',
        [theme.fn.smallerThan('md')]: { gridTemplateColumns: 'minmax(0, 1fr)' },
      })}
    >
      {graph}
      {panel !== null && (
        <Box component="aside" aria-label={label} className="ct-panel" p="md">
          {panel}
        </Box>
      )}
    </Box>
  );
}

export function DetailHeader({
  title,
  subtitle,
  onClose,
}: {
  title: ReactNode;
  subtitle: ReactNode;
  onClose: () => void;
}) {
  return (
    <Group position="apart" align="flex-start" noWrap>
      <div style={{ minWidth: 0 }}>
        <Title order={2} size="h4" className="ct-mono" sx={{ overflowWrap: 'anywhere' }}>
          {title}
        </Title>
        <Text size="sm" color="dimmed">
          {subtitle}
        </Text>
      </div>
      <Tooltip label="Close" withinPortal>
        <ActionIcon variant="subtle" aria-label="Close step details" onClick={onClose}>
          <IconX size={18} />
        </ActionIcon>
      </Tooltip>
    </Group>
  );
}
