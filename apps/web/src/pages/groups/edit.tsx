import { type HttpError, useParsed } from '@refinedev/core';
import { Edit, RefreshButton, useForm } from '@refinedev/mantine';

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
import type { GroupDto } from '../../lib/api';
import { focusFirstInvalidField } from '../../lib/errors';
import { useProviders } from '../../lib/providers';
import { useWarnAfterRejectedSave } from '../../lib/unsaved-changes';
import {
  type GroupFormValues,
  GroupFormFields,
  blankGroup,
  toGroupSpec,
  groupValidator,
} from './form';

export function GroupEdit() {
  const { id } = useParsed();
  const providers = useProviders();
  const form = useForm<GroupDto, HttpError, GroupFormValues, ReturnType<typeof toGroupSpec>>({
    initialValues: { ...blankGroup, version: 0 },
    validate: groupValidator(providers.data ?? []),
    transformValues: toGroupSpec,
    refineCoreProps: {
      resource: 'groups',
      ...(id !== undefined && { id }),
      action: 'edit',
      redirect: 'show',
      mutationMode: 'pessimistic',
      onMutationError: () => focusFirstInvalidField(),
    },
  });
  useWarnAfterRejectedSave(form);
  const query = form.refineCore.query;
  const name = query?.data?.data.name;
  usePageTitle(name === undefined ? undefined : `Edit ${name}`, 'Groups');

  if (query?.isError) {
    return (
      <RecordLoadError
        error={query.error}
        onRetry={() => void query.refetch()}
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
          <RefreshButton resource="groups" {...(id !== undefined && { recordItemId: id })} />
        </>
      }
    >
      <GroupFormFields form={form} />
    </Edit>
  );
}
