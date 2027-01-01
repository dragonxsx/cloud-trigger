import type { UseFormInput } from '@mantine/form/lib/types';
import { hideNotification, showNotification } from '@mantine/notifications';
import { type BaseKey, type BaseRecord, type HttpError, useParsed } from '@refinedev/core';
import { useForm } from '@refinedev/mantine';
import { useEffect, useReducer, useState } from 'react';

import { isVersionConflict, loadOnceOptions } from '../lib/edit-record';
import { focusFirstInvalidField, notifyError } from '../lib/errors';
import { useWarnAfterRejectedSave } from '../lib/unsaved-changes';
import { confirmAction } from './confirm';

const CONFLICT_NOTICE = 'edit-conflict';
const CONFLICT_NOTICE_MS = 20_000;

interface EditFormOptions<TValues, TSpec> extends Pick<
  UseFormInput<TValues, (values: TValues) => TSpec>,
  'validate'
> {
  readonly resource: string;
  readonly noun: string;
  readonly initialValues: TValues & { version: number };
  readonly transformValues: (values: TValues) => TSpec;
  readonly onRejected?: () => void;
}

interface Revisions {
  readonly record: unknown;
  readonly revision: number;
}

const countRevisions = (current: Revisions, record: unknown): Revisions =>
  current.record === record ? current : { record, revision: current.revision + 1 };

export function useEditForm<TRecord extends BaseRecord, TValues, TSpec>({
  resource,
  noun,
  initialValues,
  validate,
  transformValues,
  onRejected = focusFirstInvalidField,
}: EditFormOptions<TValues, TSpec>) {
  const { id } = useParsed();
  const [loadedId, setLoadedId] = useState<BaseKey>();
  const loaded = id !== undefined && loadedId === id;
  const form = useForm<TRecord, HttpError, TValues, TSpec>({
    initialValues,
    ...(validate !== undefined && { validate }),
    transformValues,
    refineCoreProps: {
      resource,
      ...(id !== undefined && { id }),
      action: 'edit',
      redirect: 'show',
      mutationMode: 'pessimistic',
      queryOptions: loadOnceOptions(loaded),
      errorNotification: (error) =>
        error !== undefined && isVersionConflict(error) ? false : undefined,
      onMutationError: (error) => {
        if (isVersionConflict(error)) {
          showNotification({
            id: CONFLICT_NOTICE,
            color: 'red',
            autoClose: CONFLICT_NOTICE_MS,
            title: `Someone else changed this ${noun}`,
            message:
              'Nothing was saved, and your edits are still here. Use Reload at the top of the page to replace them with the latest version.',
          });
        }
        onRejected();
      },
    },
  });
  useWarnAfterRejectedSave(form);

  const query = form.refineCore.query;
  const record = query?.data?.data;
  const fresh = query?.isSuccess === true && query.isFetchedAfterMount && !query.isFetching;
  if (fresh && !loaded) {
    setLoadedId(id);
  }

  const [{ revision }, countRecord] = useReducer(countRevisions, { record, revision: 0 });
  useEffect(() => countRecord(record), [record]);

  const fetchLatest = async () => {
    const result = await query?.refetch();
    if (result?.isError === true) {
      notifyError(`Couldn't reload the ${noun}`, result.error);
    } else {
      hideNotification(CONFLICT_NOTICE);
    }
  };
  const reload = () =>
    form.isDirty()
      ? confirmAction({
          title: 'Discard your changes?',
          message: `Reloading replaces your unsaved edits with the saved version of this ${noun}.`,
          confirmLabel: 'Discard and reload',
          cancelLabel: 'Keep editing',
          onConfirm: fetchLatest,
        })
      : fetchLatest();

  return {
    form,
    record,
    revision,
    ready: loaded,
    loadError: !loaded && query?.isError === true ? query.error : undefined,
    retry: () => void query?.refetch(),
    reloadButton: { loading: loaded && query?.isFetching === true, onClick: () => void reload() },
  };
}
