import { useWarnAboutChange } from '@refinedev/core';
import { useEffect } from 'react';
import type { NavigationType } from 'react-router';

const SIGN_IN_PATH = '/login';

export interface Departure {
  readonly unsaved: boolean;
  readonly from: string;
  readonly to: string;
  readonly action: `${NavigationType}`;
}

export const losesUnsavedChanges = ({ unsaved, from, to, action }: Departure): boolean =>
  unsaved && action !== 'REPLACE' && from !== to && to !== SIGN_IN_PATH;

export function useWarnAfterRejectedSave(form: {
  readonly isDirty: () => boolean;
  readonly refineCore: { readonly mutation: { readonly isError: boolean } };
}): void {
  const { setWarnWhen } = useWarnAboutChange();
  const dirty = form.isDirty();
  const rejected = form.refineCore.mutation.isError;
  useEffect(() => {
    if (rejected) {
      setWarnWhen(dirty);
    }
  }, [rejected, dirty, setWarnWhen]);
}
