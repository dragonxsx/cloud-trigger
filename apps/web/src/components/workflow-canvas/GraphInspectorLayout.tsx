import { ActionIcon, Box, Group, Text, Title, Tooltip } from '@mantine/core';
import { IconX } from '@tabler/icons-react';
import { type ReactNode, useEffect, useRef } from 'react';

import { HEADER_CLEARANCE_GAP, revealPanel } from '../../lib/reveal';
import { HEADER_HEIGHT } from '../AppSider';
import { SIDE_BY_SIDE_MEDIA, useStacked } from './use-stacked';

export const REVEAL_MARGIN = HEADER_HEIGHT + HEADER_CLEARANCE_GAP;

export function GraphInspectorLayout({
  graph,
  panel,
  label,
  selectedKey,
}: {
  graph: ReactNode;
  panel: ReactNode | null;
  label: string;
  selectedKey: string | null;
}) {
  const stacked = useStacked();
  const panelRef = useRef<HTMLElement>(null);
  const lastSelected = useRef(selectedKey);
  useEffect(() => {
    if (lastSelected.current === selectedKey) {
      return;
    }
    lastSelected.current = selectedKey;
    if (stacked && selectedKey !== null) {
      revealPanel(panelRef.current, 'nearest');
    }
  }, [selectedKey, stacked]);

  return (
    <Box
      sx={(theme) => ({
        display: 'grid',
        gap: theme.spacing.md,
        gridTemplateColumns: 'minmax(0, 1fr)',
        alignItems: 'start',
        ...(panel !== null && {
          [SIDE_BY_SIDE_MEDIA]: { gridTemplateColumns: 'minmax(0, 1fr) 360px' },
        }),
      })}
    >
      {graph}
      {panel !== null && (
        <Box
          component="aside"
          ref={panelRef}
          aria-label={label}
          className="ct-panel"
          p="md"
          sx={{ scrollMarginTop: REVEAL_MARGIN, scrollMarginBottom: HEADER_CLEARANCE_GAP }}
        >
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
