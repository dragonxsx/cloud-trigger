import { Anchor, Breadcrumbs, type MantineTheme, Text, Title } from '@mantine/core';
import { Breadcrumb } from '@refinedev/mantine';
import { IconArrowLeft } from '@tabler/icons-react';
import type { PointerEvent, ReactNode } from 'react';
import { Link } from 'react-router';

import { focusFirstInvalidField } from '../lib/errors';

export const backIcon = (
  <>
    <IconArrowLeft size={18} aria-hidden />
    <span className="ct-sr-only">Back</span>
  </>
);

const CRUMB_STYLES = { maxWidth: 'min(45vw, 480px)', '&&': { lineHeight: 1.55 } };

export const pageBreadcrumb = <Breadcrumb showHome={false} />;

export function RecordBreadcrumb({
  trail,
  current,
}: {
  readonly trail: readonly { readonly label: string; readonly to: string }[];
  readonly current: string;
}) {
  return (
    <Breadcrumbs
      aria-label="breadcrumb"
      styles={{
        root: { flexWrap: 'wrap', rowGap: 2 },
        separator: { marginRight: 8, marginLeft: 8, color: 'dimgray' },
      }}
    >
      {trail.map(({ label, to }) => (
        <Anchor
          key={to}
          component={Link}
          to={to}
          size="sm"
          color="dimmed"
          truncate
          sx={CRUMB_STYLES}
        >
          {label}
        </Anchor>
      ))}
      <Text size="sm" color="dimmed" aria-current="page" title={current} truncate sx={CRUMB_STYLES}>
        {current}
      </Text>
    </Breadcrumbs>
  );
}

export function PageHeading({ children }: { children: ReactNode }) {
  return (
    <Title order={1} size="h3" sx={{ overflowWrap: 'anywhere' }}>
      {children}
    </Title>
  );
}

export const stickySaveBar = {
  wrapperProps: { sx: { overflow: 'visible' }, children: null },
  footerButtonProps: {
    className: 'ct-save-bar',
    children: null,
    sx: (theme: MantineTheme) => ({
      position: 'sticky' as const,
      bottom: 0,
      zIndex: 10,
      marginInline: -theme.spacing.md,
      marginBottom: -theme.spacing.md,
      padding: `${theme.spacing.xs}px ${theme.spacing.md}px`,
      background: 'var(--ct-table-bg)',
      borderTop: `1px solid ${theme.colorScheme === 'dark' ? theme.colors.dark[4] : theme.colors.gray[3]}`,
      borderRadius: `0 0 ${theme.fn.radius()} ${theme.fn.radius()}`,
      '& > .refine-delete-button': { marginRight: 'auto' },
    }),
  },
};

export const saveWithInvalidFocus = (
  form: {
    readonly validate: () => { hasErrors: boolean };
    readonly saveButtonProps: {
      disabled: boolean;
      onClick: (event: PointerEvent<HTMLButtonElement>) => void;
    };
  },
  onInvalid: () => void = focusFirstInvalidField,
) => ({
  ...form.saveButtonProps,
  onClick: (event: PointerEvent<HTMLButtonElement>) => {
    if (form.validate().hasErrors) {
      onInvalid();
    } else {
      form.saveButtonProps.onClick(event);
    }
  },
});
