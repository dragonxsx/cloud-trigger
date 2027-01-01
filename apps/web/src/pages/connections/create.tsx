import type { HttpError } from '@refinedev/core';
import { Create, useForm } from '@refinedev/mantine';

import {
  PageHeading,
  backIcon,
  pageBreadcrumb,
  stickySaveBar,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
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

export function ConnectionCreate() {
  usePageTitle('New connection', 'Connections');
  const providers = useProviders();
  const form = useForm<
    ConnectionDto,
    HttpError,
    ConnectionFormValues,
    ReturnType<typeof toConnectionSpec>
  >({
    initialValues: blankConnection,
    validate: connectionValidator(providers.data ?? []),
    transformValues: toConnectionSpec,
    refineCoreProps: {
      resource: 'connections',
      action: 'create',
      redirect: 'show',
      onMutationError: () => focusFirstInvalidField(),
    },
  });
  useWarnAfterRejectedSave(form);

  return (
    <Create
      {...stickySaveBar}
      goBack={backIcon}
      breadcrumb={pageBreadcrumb}
      title={<PageHeading>New connection</PageHeading>}
      saveButtonProps={saveWithInvalidFocus(form)}
    >
      <ConnectionFormFields form={form} />
    </Create>
  );
}
