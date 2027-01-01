import { useOs } from '@mantine/hooks';

export type ModKey = 'Cmd' | 'Ctrl';

export const useModKey = (): ModKey => {
  const os = useOs();

  return os === 'macos' || os === 'ios' ? 'Cmd' : 'Ctrl';
};

export const shortcutList = (mod: ModKey): readonly (readonly [string, string])[] => [
  [`${mod} Z`, 'Undo'],
  [`${mod} Shift Z`, 'Redo'],
  [`${mod} D`, 'Duplicate the selected step'],
  ['Del', 'Delete the selected step or edge'],
  ['Esc', 'Clear the selection'],
  ['Shift 1', 'Fit the graph in view'],
  [`${mod} S`, 'Save'],
  ['?', 'Show these shortcuts'],
];
