import type { HttpError } from '@refinedev/core';
import { Create, useForm } from '@refinedev/mantine';

import {
  PageHeading,
  backIcon,
  pageBreadcrumb,
  stickySaveBar,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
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

export function GroupCreate() {
  const providers = useProviders();
  const form = useForm<GroupDto, HttpError, GroupFormValues, ReturnType<typeof toGroupSpec>>({
    initialValues: blankGroup,
    validate: groupValidator(providers.data ?? []),
    transformValues: toGroupSpec,
    refineCoreProps: {
      resource: 'groups',
      action: 'create',
      redirect: 'show',
      onMutationError: () => focusFirstInvalidField(),
    },
  });
  useWarnAfterRejectedSave(form);

  return (
    <Create
      title={<PageHeading>New group</PageHeading>}
      {...stickySaveBar}
      goBack={backIcon}
      breadcrumb={pageBreadcrumb}
      saveButtonProps={saveWithInvalidFocus(form)}
    >
      <GroupFormFields form={form} />
    </Create>
  );
}
