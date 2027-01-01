import { ActionIcon, TextInput, type TextInputProps } from '@mantine/core';
import { IconEye, IconEyeOff } from '@tabler/icons-react';
import { forwardRef, useState } from 'react';

import { revealLabel } from '../lib/reveal-label';

interface SecretInputProps extends Omit<
  TextInputProps,
  'type' | 'rightSection' | 'rightSectionWidth' | 'styles'
> {
  readonly noun?: string;
}

const HIDE_NATIVE_REVEAL = {
  input: { '&::-ms-reveal, &::-ms-clear': { display: 'none' } },
};

export const SecretInput = forwardRef<HTMLInputElement, SecretInputProps>(function SecretInput(
  { noun, ...props },
  ref,
) {
  const [visible, setVisible] = useState(false);
  const named = noun ?? (typeof props.label === 'string' ? props.label : 'value');
  const toggle = (
    <ActionIcon
      variant="subtle"
      aria-label={revealLabel(named, visible)}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => setVisible((shown) => !shown)}
    >
      {visible ? <IconEyeOff size={16} aria-hidden /> : <IconEye size={16} aria-hidden />}
    </ActionIcon>
  );

  return (
    <TextInput
      autoCapitalize="none"
      spellCheck={false}
      {...props}
      ref={ref}
      type={visible ? 'text' : 'password'}
      styles={HIDE_NATIVE_REVEAL}
      {...(props.disabled !== true && { rightSection: toggle })}
    />
  );
});
