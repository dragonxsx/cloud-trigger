import { type HttpError, useParsed } from '@refinedev/core';
import { Edit, useForm } from '@refinedev/mantine';

import { ListButton } from '../../components/nav-buttons';
import {
  PageHeading,
  backIcon,
  pageBreadcrumb,
  stickySaveBar,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
import { RecordLoadError } from '../../components/PageState';
import { usePageTitle } from '../../components/usePageTitle';
import type { ConnectionDto } from '../../lib/api';
import { focusFirstInvalidField } from '../../lib/errors';
import { useProviders } from '../../lib/providers';
import { useWarnAfterRejectedSave } from '../../lib/unsaved-changes';
import {
  type ConnectionFormValues,
  blankConnection,
  connectionValidator,
  toConnectionSpec,
} from './connection-values';
import { ConnectionFormFields } from './form';

export function ConnectionEdit() {
  const { id } = useParsed();
  const providers = useProviders();
  const form = useForm<
    ConnectionDto,
    HttpError,
    ConnectionFormValues,
    ReturnType<typeof toConnectionSpec>
  >({
    initialValues: { ...blankConnection, version: 0 },
    validate: connectionValidator(providers.data ?? []),
    transformValues: toConnectionSpec,
    refineCoreProps: {
      resource: 'connections',
      ...(id !== undefined && { id }),
      action: 'edit',
      redirect: 'show',
      mutationMode: 'pessimistic',
      onMutationError: () => focusFirstInvalidField(),
    },
  });
  useWarnAfterRejectedSave(form);
  const query = form.refineCore.query;
  const record = query?.data?.data;
  const heading = record === undefined ? 'Edit connection' : `Edit ${record.name || record.key}`;
  usePageTitle(heading, 'Connections');

  if (query?.isError) {
    return (
      <RecordLoadError
        error={query.error}
        onRetry={() => void query.refetch()}
        resource="Connection"
        listPath="/connections"
        listLabel="Connections"
      />
    );
  }

  return (
    <Edit
      {...stickySaveBar}
      goBack={backIcon}
      breadcrumb={pageBreadcrumb}
      title={<PageHeading>{heading}</PageHeading>}
      saveButtonProps={saveWithInvalidFocus(form)}
      headerButtons={<ListButton resource="connections" />}
    >
      <ConnectionFormFields form={form} editing />
    </Edit>
  );
}
