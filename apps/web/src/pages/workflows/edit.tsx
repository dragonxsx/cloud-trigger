import { type HttpError, useParsed } from '@refinedev/core';
import { Edit, RefreshButton, useForm } from '@refinedev/mantine';
import { useReducer } from 'react';

import { ListButton } from '../../components/nav-buttons';
import {
  PageHeading,
  backIcon,
  pageBreadcrumb,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
import { RecordLoadError } from '../../components/PageState';
import { usePageTitle } from '../../components/usePageTitle';
import type { WorkflowDto } from '../../lib/api';
import { useProviders } from '../../lib/providers';
import { useWarnAfterRejectedSave } from '../../lib/unsaved-changes';
import { WorkflowFormFields } from './form';
import {
  type WorkflowFormValues,
  blankWorkflow,
  toWorkflowSpec,
  workflowValidator,
} from './workflow-values';

export function WorkflowEdit() {
  const { id } = useParsed();
  const [invalidAttempt, flagInvalid] = useReducer((attempt: number) => attempt + 1, 0);
  const providers = useProviders();
  const form = useForm<
    WorkflowDto,
    HttpError,
    WorkflowFormValues,
    ReturnType<typeof toWorkflowSpec>
  >({
    initialValues: { ...blankWorkflow, version: 0 },
    validate: workflowValidator(providers.data ?? []),
    transformValues: toWorkflowSpec,
    refineCoreProps: {
      resource: 'workflows',
      ...(id !== undefined && { id }),
      action: 'edit',
      redirect: 'show',
      mutationMode: 'pessimistic',
      onMutationError: () => flagInvalid(),
    },
  });
  useWarnAfterRejectedSave(form);
  const query = form.refineCore.query;
  const name = query?.data?.data.name;
  usePageTitle(name === undefined ? undefined : `Edit ${name}`, 'Workflows');

  if (query?.isError) {
    return (
      <RecordLoadError
        error={query.error}
        onRetry={() => void query.refetch()}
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
          <RefreshButton resource="workflows" {...(id !== undefined && { recordItemId: id })} />
        </>
      }
    >
      <WorkflowFormFields
        form={form}
        invalidAttempt={invalidAttempt}
        onSave={() => {
          if (form.validate().hasErrors) {
            flagInvalid();
          } else {
            form.onSubmit((values) => {
              form.refineCore.onFinish(values).catch(() => undefined);
            })();
          }
        }}
      />
    </Edit>
  );
}
