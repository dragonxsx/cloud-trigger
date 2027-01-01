import type { HttpError } from '@refinedev/core';
import { Create, useForm } from '@refinedev/mantine';
import { useReducer } from 'react';

import {
  PageHeading,
  backIcon,
  pageBreadcrumb,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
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

export function WorkflowCreate() {
  const [invalidAttempt, flagInvalid] = useReducer((attempt: number) => attempt + 1, 0);
  const providers = useProviders();
  const form = useForm<
    WorkflowDto,
    HttpError,
    WorkflowFormValues,
    ReturnType<typeof toWorkflowSpec>
  >({
    initialValues: blankWorkflow,
    validate: workflowValidator(providers.data ?? []),
    transformValues: toWorkflowSpec,
    refineCoreProps: {
      resource: 'workflows',
      action: 'create',
      redirect: 'show',
      onMutationError: () => flagInvalid(),
    },
  });
  useWarnAfterRejectedSave(form);

  return (
    <Create
      title={<PageHeading>New workflow</PageHeading>}
      goBack={backIcon}
      breadcrumb={pageBreadcrumb}
      saveButtonProps={saveWithInvalidFocus(form, flagInvalid)}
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
    </Create>
  );
}
