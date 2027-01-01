import { JobId } from '@cloud-trigger/core';
import { Alert, List, Stack, Text } from '@mantine/core';
import type { HttpError } from '@refinedev/core';
import { Create, useForm } from '@refinedev/mantine';
import { useQuery } from '@tanstack/react-query';
import { useReducer, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';

import {
  PageHeading,
  backIcon,
  pageBreadcrumb,
  saveWithInvalidFocus,
} from '../../components/page-chrome';
import { FormSkeleton, RecordLoadError } from '../../components/PageState';
import { usePageTitle } from '../../components/usePageTitle';
import { type GroupDto, type JobDto, type WorkflowDto, client } from '../../lib/api';
import { useProviders } from '../../lib/providers';
import { useWarnAfterRejectedSave } from '../../lib/unsaved-changes';
import { lostOnExpand, workflowFromJob } from './expand-job';
import { type FollowerTree, type Following, loadFollowers } from './followers';
import { WorkflowFormFields } from './form';
import {
  type WorkflowFormValues,
  blankWorkflow,
  toWorkflowSpec,
  workflowValidator,
} from './workflow-values';

interface ExpandedJob {
  readonly job: JobDto;
  readonly group: GroupDto | undefined;
  readonly tree: FollowerTree;
  readonly addBlankStep: boolean;
}

function ExpandNotice({ job, group, tree }: ExpandedJob) {
  const lost = lostOnExpand(job, group?.defaultPolicy);

  return (
    <Alert color="signal" variant="light" mb="md" title={`Expanding the job ${job.name}`}>
      <Stack spacing={4}>
        <Text size="sm">
          Nothing changes until you save. Then the job becomes the first step and keeps its run
          history, and its trigger moves to the workflow. Deleting the workflow later deletes the
          job too. Workflows are not in the calendar feed or the YAML export.
        </Text>
        {tree.followers.length > 0 && (
          <Text size="sm">
            The jobs that run after it are steps here too. They stay separate jobs, but only this
            workflow starts them.
          </Text>
        )}
        {tree.leftOut.length > 0 && (
          <Text size="sm">
            {tree.leftOut.map((follower) => follower.name).join(', ')} also{' '}
            {tree.leftOut.length === 1 ? 'runs' : 'run'} after it, and{' '}
            {tree.leftOut.length === 1 ? 'keeps' : 'keep'} doing so outside the workflow.
          </Text>
        )}
        {lost.length > 0 && (
          <>
            <Text size="sm">These job settings work differently on a workflow:</Text>
            <List size="sm">
              {lost.map((line) => (
                <List.Item key={line}>{line}</List.Item>
              ))}
            </List>
          </>
        )}
      </Stack>
    </Alert>
  );
}

function CreateForm({ expanded }: { expanded: ExpandedJob | undefined }) {
  const [invalidAttempt, flagInvalid] = useReducer((attempt: number) => attempt + 1, 0);
  const saving = useRef(false);
  const [initialValues] = useState(() =>
    expanded === undefined
      ? blankWorkflow
      : workflowFromJob({
          job: expanded.job,
          inherited: expanded.group?.defaultPolicy,
          groupEnvironment: expanded.group?.environment ?? null,
          followers: expanded.tree.followers,
          addBlankStep: expanded.addBlankStep,
        }),
  );
  const providers = useProviders();
  const form = useForm<
    WorkflowDto,
    HttpError,
    WorkflowFormValues,
    ReturnType<typeof toWorkflowSpec>
  >({
    initialValues,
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
      title={<PageHeading>{expanded ? `Expand ${expanded.job.name}` : 'New workflow'}</PageHeading>}
      goBack={backIcon}
      breadcrumb={pageBreadcrumb}
      saveButtonProps={saveWithInvalidFocus(form, flagInvalid)}
    >
      {expanded !== undefined && <ExpandNotice {...expanded} />}
      <WorkflowFormFields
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
    </Create>
  );
}

const followingOf = async (id: JobDto['id']): Promise<Following> => {
  const { downstream, downstreamWorkflows } = await client.jobs.dependencies({ id });

  return {
    jobs: await Promise.all(downstream.map((follower) => client.jobs.get({ id: follower.id }))),
    leadsToWorkflow: downstreamWorkflows.length > 0,
  };
};

function ExpandJob({ jobId, addBlankStep }: { jobId: string; addBlankStep: boolean }) {
  const source = useQuery({
    queryKey: ['expand-job', jobId, addBlankStep],
    queryFn: async (): Promise<ExpandedJob> => {
      const job = await client.jobs.get({ id: JobId.parse(jobId) });

      return {
        job,
        group: job.groupId === null ? undefined : await client.groups.get({ id: job.groupId }),
        tree: await loadFollowers(job.id, followingOf),
        addBlankStep,
      };
    },
    gcTime: 0,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  if (source.isError) {
    return (
      <RecordLoadError
        error={source.error}
        onRetry={() => void source.refetch()}
        resource="Job"
        listPath="/jobs"
        listLabel="Jobs"
      />
    );
  }

  return source.data ? <CreateForm expanded={source.data} /> : <FormSkeleton />;
}

export function WorkflowCreate() {
  const [params] = useSearchParams();
  const fromJob = params.get('fromJob');
  usePageTitle(fromJob === null ? 'New workflow' : 'Expand job', 'Workflows');

  return fromJob === null ? (
    <CreateForm expanded={undefined} />
  ) : (
    <ExpandJob key={fromJob} jobId={fromJob} addBlankStep={!params.has('chain')} />
  );
}
