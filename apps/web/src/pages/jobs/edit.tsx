import { Title } from '@mantine/core';
import { Edit } from '@refinedev/mantine';

import { ListButton, ReloadButton } from '../../components/nav-buttons';
import {
  backIcon,
  pageBreadcrumb,
  stickySaveBar,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
import { FormSkeleton, RecordLoadError } from '../../components/PageState';
import { useEditForm } from '../../components/useEditForm';
import { usePageTitle } from '../../components/usePageTitle';
import type { JobDto } from '../../lib/api';
import { useProviders } from '../../lib/providers';
import { JobFormFields, toSpec } from './form';
import { type JobFormValues, blankJob, changedPanels, jobValidator } from './job-values';

export function JobEdit() {
  const providers = useProviders();
  const { form, record, revision, ready, loadError, retry, reloadButton } = useEditForm<
    JobDto,
    JobFormValues,
    ReturnType<typeof toSpec>
  >({
    resource: 'jobs',
    noun: 'job',
    initialValues: { ...blankJob, version: 0 },
    validate: jobValidator(providers.data ?? []),
    transformValues: toSpec,
  });
  const name = record?.name;
  usePageTitle(name === undefined ? 'Edit job' : `Edit ${name}`, 'Jobs');

  if (loadError) {
    return (
      <RecordLoadError
        error={loadError}
        onRetry={retry}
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
      headerButtons={
        <>
          <ListButton resource="jobs" />
          <ReloadButton {...reloadButton} />
        </>
      }
    >
      {ready ? (
        <JobFormFields
          key={revision}
          form={form}
          initiallyOpen={record === undefined ? [] : changedPanels(record)}
        />
      ) : (
        <FormSkeleton />
      )}
    </Edit>
  );
}
