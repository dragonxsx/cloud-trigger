import { Menu, Text } from '@mantine/core';
import {
  IconBolt,
  IconBriefcase,
  IconSitemap,
  IconUserCheck,
  type TablerIcon,
} from '@tabler/icons-react';
import { type ReactElement, useState } from 'react';

import type { StepKind } from '../../lib/workflow-edit';
import { useEscapeToClose } from './use-escape-to-close';

export const STEP_KINDS: readonly {
  readonly kind: StepKind;
  readonly label: string;
  readonly description: string;
  readonly icon: TablerIcon;
}[] = [
  {
    kind: 'inline',
    label: 'Inline job',
    description: 'Call a target with its own payload',
    icon: IconBolt,
  },
  {
    kind: 'job',
    label: 'Existing job',
    description: 'Run a job you already defined',
    icon: IconBriefcase,
  },
  {
    kind: 'approval',
    label: 'Approval gate',
    description: 'Wait until someone approves',
    icon: IconUserCheck,
  },
  {
    kind: 'workflow',
    label: 'Sub-workflow',
    description: 'Run another workflow and wait for it',
    icon: IconSitemap,
  },
];

export function StepKindItems({ onPick }: { onPick: (kind: StepKind) => void }) {
  return (
    <>
      {STEP_KINDS.map(({ kind, label, description, icon: KindIcon }) => (
        <Menu.Item key={kind} icon={<KindIcon size={16} />} onClick={() => onPick(kind)}>
          <Text size="sm">{label}</Text>
          <Text size="xs" color="dimmed">
            {description}
          </Text>
        </Menu.Item>
      ))}
    </>
  );
}

export function AddStepMenu({
  target,
  label,
  onPick,
}: {
  target: ReactElement;
  label?: string;
  onPick: (kind: StepKind) => void;
}) {
  const [opened, setOpened] = useState(false);
  useEscapeToClose(opened, () => setOpened(false));

  return (
    <Menu
      opened={opened}
      onChange={setOpened}
      withinPortal
      position="bottom-start"
      shadow="md"
      width={260}
    >
      <Menu.Target>{target}</Menu.Target>
      <Menu.Dropdown>
        {label !== undefined && <Menu.Label>{label}</Menu.Label>}
        <StepKindItems onPick={onPick} />
      </Menu.Dropdown>
    </Menu>
  );
}
