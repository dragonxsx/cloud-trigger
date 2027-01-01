import {
  ActionIcon,
  Button,
  Divider,
  Group,
  Kbd,
  Paper,
  Popover,
  Stack,
  Table,
  Text,
  Tooltip,
  UnstyledButton,
} from '@mantine/core';
import {
  IconAlertTriangle,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconFocusCentered,
  IconKeyboard,
  IconLayoutDistributeVertical,
  IconPlus,
} from '@tabler/icons-react';
import type { ReactElement } from 'react';

import { countOf } from '../../lib/format';
import type { StepKind } from '../../lib/workflow-edit';
import { AddStepMenu } from './AddStepMenu';
import { shortcutList, useModKey } from './shortcuts';
import type { CanvasSelection } from './types';

export interface CanvasIssue {
  readonly id: string;
  readonly where: string;
  readonly message: string;
  readonly selection: CanvasSelection;
}

export type ToolbarPopover = 'shortcuts' | 'issues' | null;

function ToolButton({
  label,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactElement;
}) {
  return (
    <Tooltip label={label} withinPortal>
      <ActionIcon variant="subtle" aria-label={label} disabled={disabled} onClick={onClick}>
        {children}
      </ActionIcon>
    </Tooltip>
  );
}

export function CanvasToolbar({
  canUndo,
  canRedo,
  issues,
  openPopover,
  onPopoverChange,
  onAdd,
  onUndo,
  onRedo,
  onTidy,
  onFit,
  onIssue,
}: {
  canUndo: boolean;
  canRedo: boolean;
  issues: readonly CanvasIssue[];
  openPopover: ToolbarPopover;
  onPopoverChange: (popover: ToolbarPopover) => void;
  onAdd: (kind: StepKind) => void;
  onUndo: () => void;
  onRedo: () => void;
  onTidy: () => void;
  onFit: () => void;
  onIssue: (issue: CanvasIssue) => void;
}) {
  const mod = useModKey();
  const setShortcutsOpen = (open: boolean) => onPopoverChange(open ? 'shortcuts' : null);
  const setIssuesOpen = (open: boolean) => onPopoverChange(open ? 'issues' : null);

  return (
    <Paper withBorder shadow="xs" p={4} radius="md">
      <Group spacing={4} noWrap>
        <AddStepMenu
          onPick={onAdd}
          target={
            <Button size="xs" compact leftIcon={<IconPlus size={14} />}>
              Add step
            </Button>
          }
        />
        <Divider orientation="vertical" />
        <ToolButton label={`Undo (${mod}+Z)`} disabled={!canUndo} onClick={onUndo}>
          <IconArrowBackUp size={18} />
        </ToolButton>
        <ToolButton label={`Redo (${mod}+Shift+Z)`} disabled={!canRedo} onClick={onRedo}>
          <IconArrowForwardUp size={18} />
        </ToolButton>
        <Divider orientation="vertical" />
        <ToolButton label="Tidy up the layout" onClick={onTidy}>
          <IconLayoutDistributeVertical size={18} />
        </ToolButton>
        <ToolButton label="Fit in view (Shift+1)" onClick={onFit}>
          <IconFocusCentered size={18} />
        </ToolButton>
        <Popover
          opened={openPopover === 'shortcuts'}
          onChange={setShortcutsOpen}
          closeOnEscape={false}
          withinPortal
          position="bottom-start"
          shadow="md"
        >
          <Popover.Target>
            <ActionIcon
              variant="subtle"
              aria-label="Keyboard shortcuts (?)"
              onClick={() => setShortcutsOpen(openPopover !== 'shortcuts')}
            >
              <IconKeyboard size={18} />
            </ActionIcon>
          </Popover.Target>
          <Popover.Dropdown>
            <Table fontSize="sm" verticalSpacing={4}>
              <tbody>
                {shortcutList(mod).map(([keys, action]) => (
                  <tr key={keys}>
                    <td>
                      <Group spacing={4} noWrap>
                        {keys.split(' ').map((key) => (
                          <Kbd key={key}>{key}</Kbd>
                        ))}
                      </Group>
                    </td>
                    <td>{action}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Popover.Dropdown>
        </Popover>
        {issues.length > 0 && (
          <>
            <Divider orientation="vertical" />
            <Popover
              opened={openPopover === 'issues'}
              onChange={setIssuesOpen}
              closeOnEscape={false}
              withinPortal
              position="bottom-start"
              shadow="md"
              width={320}
            >
              <Popover.Target>
                <Button
                  size="xs"
                  compact
                  color="red"
                  variant="light"
                  leftIcon={<IconAlertTriangle size={14} />}
                  onClick={() => setIssuesOpen(openPopover !== 'issues')}
                >
                  {countOf(issues.length, 'issue')}
                </Button>
              </Popover.Target>
              <Popover.Dropdown p={4}>
                <Stack spacing={0}>
                  {issues.map((issue) => (
                    <UnstyledButton
                      key={issue.id}
                      className="ct-issue"
                      p="xs"
                      onClick={() => onIssue(issue)}
                    >
                      <Text size="xs" weight={600} className="ct-mono">
                        {issue.where}
                      </Text>
                      <Text size="sm">{issue.message}</Text>
                    </UnstyledButton>
                  ))}
                </Stack>
              </Popover.Dropdown>
            </Popover>
          </>
        )}
      </Group>
    </Paper>
  );
}
