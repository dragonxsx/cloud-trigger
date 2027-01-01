import { Button, type ButtonProps } from '@mantine/core';
import { useCreateButton, useEditButton, useListButton } from '@refinedev/core';
import { IconList, IconPencil, IconRefresh, IconSquarePlus } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

interface NavButtonProps extends Pick<
  ButtonProps,
  'variant' | 'size' | 'compact' | 'disabled' | 'color'
> {
  readonly 'aria-label'?: string;
}

interface NavTarget {
  readonly to: string;
  readonly label: string;
  readonly title: string;
  readonly disabled: boolean;
  readonly hidden: boolean;
}

function NavButton({
  target,
  icon,
  disabled = false,
  ...props
}: NavButtonProps & { readonly target: NavTarget; readonly icon: ReactNode }) {
  if (target.hidden) {
    return null;
  }
  const described = { ...props, ...(target.title !== '' && { title: target.title }) };

  return disabled || target.disabled || target.to === '' ? (
    <Button {...described} leftIcon={icon} disabled>
      {target.label}
    </Button>
  ) : (
    <Button {...described} component={Link} to={target.to} leftIcon={icon}>
      {target.label}
    </Button>
  );
}

export function CreateButton({
  resource,
  ...props
}: NavButtonProps & { readonly resource: string }) {
  const target = useCreateButton({ resource });

  return <NavButton {...props} target={target} icon={<IconSquarePlus size={18} aria-hidden />} />;
}

export function EditButton({
  resource,
  recordItemId,
  ...props
}: NavButtonProps & { readonly resource: string; readonly recordItemId: string }) {
  const target = useEditButton({ resource, id: recordItemId });
  const icon = <IconPencil size={props.compact ? 16 : 18} aria-hidden />;

  return <NavButton variant="default" {...props} target={target} icon={icon} />;
}

export function ListButton({ resource, ...props }: NavButtonProps & { readonly resource: string }) {
  const target = useListButton({ resource });

  return (
    <NavButton
      variant="default"
      {...props}
      target={target}
      icon={<IconList size={18} aria-hidden />}
    />
  );
}

export function ReloadButton({
  loading,
  onClick,
}: {
  readonly loading: boolean;
  readonly onClick: () => void;
}) {
  return (
    <Button
      variant="default"
      leftIcon={<IconRefresh size={18} aria-hidden />}
      loading={loading}
      onClick={onClick}
    >
      Reload
    </Button>
  );
}
