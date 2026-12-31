import { Edit } from '@refinedev/mantine';

import { ListButton, ReloadButton } from '../../components/nav-buttons';
import {
  PageHeading,
  backIcon,
  pageBreadcrumb,
  stickySaveBar,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
import { FormSkeleton, RecordLoadError } from '../../components/PageState';
import { useEditForm } from '../../components/useEditForm';
import { usePageTitle } from '../../components/usePageTitle';
import type { ConnectionDto } from '../../lib/api';
import { useProviders } from '../../lib/providers';
import {
  type ConnectionFormValues,
  blankConnection,
  connectionValidator,
  toConnectionSpec,
} from './connection-values';
import { ConnectionFormFields } from './form';

export function ConnectionEdit() {
  const providers = useProviders();
  const { form, record, revision, ready, loadError, retry, reloadButton } = useEditForm<
    ConnectionDto,
    ConnectionFormValues,
    ReturnType<typeof toConnectionSpec>
  >({
    resource: 'connections',
    noun: 'connection',
    initialValues: { ...blankConnection, version: 0 },
    validate: connectionValidator(providers.data ?? []),
    transformValues: toConnectionSpec,
  });
  const heading = record === undefined ? 'Edit connection' : `Edit ${record.name || record.key}`;
  usePageTitle(heading, 'Connections');

  if (loadError) {
    return (
      <RecordLoadError
        error={loadError}
        onRetry={retry}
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
      headerButtons={
        <>
          <ListButton resource="connections" />
          <ReloadButton {...reloadButton} />
        </>
      }
    >
      {ready ? <ConnectionFormFields key={revision} form={form} editing /> : <FormSkeleton />}
    </Edit>
  );
}
