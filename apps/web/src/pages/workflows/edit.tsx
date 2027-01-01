import { Edit } from '@refinedev/mantine';
import { useReducer, useRef } from 'react';

import { ListButton, ReloadButton } from '../../components/nav-buttons';
import {
  PageHeading,
  backIcon,
  pageBreadcrumb,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
import { FormSkeleton, RecordLoadError } from '../../components/PageState';
import { useEditForm } from '../../components/useEditForm';
import { usePageTitle } from '../../components/usePageTitle';
import type { WorkflowDto } from '../../lib/api';
import { useProviders } from '../../lib/providers';
import { WorkflowFormFields } from './form';
import {
  type WorkflowFormValues,
  blankWorkflow,
  toWorkflowSpec,
  workflowValidator,
} from './workflow-values';

export function WorkflowEdit() {
  const [invalidAttempt, flagInvalid] = useReducer((attempt: number) => attempt + 1, 0);
  const saving = useRef(false);
  const providers = useProviders();
  const { form, record, revision, ready, loadError, retry, reloadButton } = useEditForm<
    WorkflowDto,
    WorkflowFormValues,
    ReturnType<typeof toWorkflowSpec>
  >({
    resource: 'workflows',
    noun: 'workflow',
    initialValues: { ...blankWorkflow, version: 0 },
    validate: workflowValidator(providers.data ?? []),
    transformValues: toWorkflowSpec,
    onRejected: flagInvalid,
  });
  const name = record?.name;
  usePageTitle(name === undefined ? undefined : `Edit ${name}`, 'Workflows');

  if (loadError) {
    return (
      <RecordLoadError
        error={loadError}
        onRetry={retry}
        resource="Workflow"
        listPath="/workflows"
        listLabel="Workflows"
      />
    );
  }

  return (
    <Edit
      title={<PageHeading>{name === undefined ? 'Edit workflow' : `Edit ${name}`}</PageHeading>}
      goBack={backIcon}
      breadcrumb={pageBreadcrumb}
      saveButtonProps={saveWithInvalidFocus(form, flagInvalid)}
      headerButtons={
        <>
          <ListButton resource="workflows" />
          <ReloadButton {...reloadButton} />
        </>
      }
    >
      {ready ? (
        <WorkflowFormFields
          key={revision}
          form={form}
          invalidAttempt={invalidAttempt}
          onSave={() => {
            if (saving.current || form.refineCore.formLoading) {
              return;
            }
            if (form.validate().hasErrors) {
              flagInvalid();
            } else {
              form.onSubmit((values) => {
                saving.current = true;
                form.refineCore.onFinish(values).catch(() => {
                  saving.current = false;
                });
              })();
            }
          }}
        />
      ) : (
        <FormSkeleton />
      )}
    </Edit>
  );
}
