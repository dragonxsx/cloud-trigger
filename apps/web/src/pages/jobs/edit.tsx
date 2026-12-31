import { Title } from '@mantine/core';
import { type HttpError, useParsed } from '@refinedev/core';
import { Edit, useForm } from '@refinedev/mantine';

import { ListButton } from '../../components/nav-buttons';
import {
  backIcon,
  pageBreadcrumb,
  stickySaveBar,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
import { RecordLoadError } from '../../components/PageState';
import { usePageTitle } from '../../components/usePageTitle';
import type { JobDto } from '../../lib/api';
import { focusFirstInvalidField } from '../../lib/errors';
import { useProviders } from '../../lib/providers';
import { useWarnAfterRejectedSave } from '../../lib/unsaved-changes';
import { JobFormFields, toSpec } from './form';
import { type JobFormValues, blankJob, changedPanels, jobValidator } from './job-values';

export function JobEdit() {
  const { id } = useParsed();
  const providers = useProviders();
  const form = useForm<JobDto, HttpError, JobFormValues, ReturnType<typeof toSpec>>({
    initialValues: { ...blankJob, version: 0 },
    validate: jobValidator(providers.data ?? []),
    transformValues: toSpec,
    refineCoreProps: {
      resource: 'jobs',
      ...(id !== undefined && { id }),
      action: 'edit',
      redirect: 'show',
      mutationMode: 'pessimistic',
      onMutationError: () => focusFirstInvalidField(),
    },
  });
  useWarnAfterRejectedSave(form);
  const query = form.refineCore.query;
  const job = query?.data?.data;
  const name = job?.name;
  usePageTitle(name === undefined ? 'Edit job' : `Edit ${name}`, 'Jobs');

  if (query?.isError) {
    return (
      <RecordLoadError
        error={query.error}
        onRetry={() => void query.refetch()}
        resource="Job"
        listPath="/jobs"
        listLabel="Jobs"
      />
    );
  }

  return (
    <Edit
      {...stickySaveBar}
      goBack={backIcon}
      breadcrumb={pageBreadcrumb}
      title={
        <Title order={1} size="h3">
          {name === undefined ? 'Edit job' : `Edit ${name}`}
        </Title>
      }
      saveButtonProps={saveWithInvalidFocus(form)}
      headerButtons={<ListButton resource="jobs" />}
    >
      <JobFormFields
        key={job === undefined ? 'loading' : 'loaded'}
        form={form}
        initiallyOpen={job === undefined ? [] : changedPanels(job)}
      />
    </Edit>
  );
}
