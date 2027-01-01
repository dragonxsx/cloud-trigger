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
import type { GroupDto } from '../../lib/api';
import { useProviders } from '../../lib/providers';
import {
  type GroupFormValues,
  GroupFormFields,
  blankGroup,
  toGroupSpec,
  groupValidator,
} from './form';

export function GroupEdit() {
  const providers = useProviders();
  const { form, record, revision, ready, loadError, retry, reloadButton } = useEditForm<
    GroupDto,
    GroupFormValues,
    ReturnType<typeof toGroupSpec>
  >({
    resource: 'groups',
    noun: 'group',
    initialValues: { ...blankGroup, version: 0 },
    validate: groupValidator(providers.data ?? []),
    transformValues: toGroupSpec,
  });
  const name = record?.name;
  usePageTitle(name === undefined ? undefined : `Edit ${name}`, 'Groups');

  if (loadError) {
    return (
      <RecordLoadError
        error={loadError}
        onRetry={retry}
        resource="Group"
        listPath="/groups"
        listLabel="Groups"
      />
    );
  }

  return (
    <Edit
      title={<PageHeading>{name === undefined ? 'Edit group' : `Edit ${name}`}</PageHeading>}
      {...stickySaveBar}
      goBack={backIcon}
      breadcrumb={pageBreadcrumb}
      saveButtonProps={saveWithInvalidFocus(form)}
      headerButtons={
        <>
          <ListButton resource="groups" />
          <ReloadButton {...reloadButton} />
        </>
      }
    >
      {ready ? <GroupFormFields key={revision} form={form} /> : <FormSkeleton />}
    </Edit>
  );
}
