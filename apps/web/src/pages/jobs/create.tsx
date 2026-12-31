import { Title } from '@mantine/core';
import type { HttpError } from '@refinedev/core';
import { Create, useForm } from '@refinedev/mantine';

import {
  backIcon,
  pageBreadcrumb,
  stickySaveBar,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
import { usePageTitle } from '../../components/usePageTitle';
import type { JobDto } from '../../lib/api';
import { focusFirstInvalidField } from '../../lib/errors';
import { useProviders } from '../../lib/providers';
import { useWarnAfterRejectedSave } from '../../lib/unsaved-changes';
import { JobFormFields, toSpec } from './form';
import { type JobFormValues, blankJob, jobValidator } from './job-values';

export function JobCreate() {
  usePageTitle('New job', 'Jobs');
  const providers = useProviders();
  const form = useForm<JobDto, HttpError, JobFormValues, ReturnType<typeof toSpec>>({
    initialValues: blankJob,
    validate: jobValidator(providers.data ?? []),
    transformValues: toSpec,
    refineCoreProps: {
      resource: 'jobs',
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
      title={
        <Title order={1} size="h3">
          New job
        </Title>
      }
      saveButtonProps={saveWithInvalidFocus(form)}
    >
      <JobFormFields form={form} />
    </Create>
  );
}
