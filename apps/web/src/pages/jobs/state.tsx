import { Badge, Group, Tooltip } from '@mantine/core';

import type { JobDto } from '../../lib/api';
import { countOf } from '../../lib/format';
import { isHeld } from '../../lib/job-state';
import { HintBadge, LateBadge, STATUS } from '../../lib/status';

type JobStateFields = Pick<
  JobDto,
  | 'enabled'
  | 'pausedReason'
  | 'schedule'
  | 'slaBreachedAt'
  | 'upstreamJobIds'
  | 'upstreamWorkflowIds'
  | 'eventSource'
  | 'workflowId'
  | 'heldBy'
  | 'trigger'
>;

const EVENT_TRIGGERS = new Set(['webhook']);

export const DISABLED_HINT =
  'Turned off in the job settings. Enable it to schedule runs again; Resume does not apply.';

export function JobState({ job }: { job: JobStateFields }) {
  return (
    <Group spacing={4}>
      <ScheduleState job={job} />
      {job.schedule.consecutiveFailures > 0 && (
        <FailingBadge count={job.schedule.consecutiveFailures} />
      )}
      {job.slaBreachedAt !== null && <LateBadge reasons={['No recent successful run']} />}
    </Group>
  );
}

function FailingBadge({ count }: { count: number }) {
  const hint = `${countOf(count, 'failed run')} in a row`;

  return (
    <Tooltip label={hint} withArrow events={{ hover: true, focus: true, touch: true }}>
      <Badge
        tabIndex={0}
        radius="sm"
        leftSection={
          <span style={{ display: 'inline-flex', color: STATUS.failed.color }}>
            {STATUS.failed.icon}
          </span>
        }
        styles={{
          root: {
            color: 'var(--ct-ink)',
            background: `color-mix(in srgb, ${STATUS.failed.color} 16%, transparent)`,
            textTransform: 'none',
            fontWeight: 600,
            cursor: 'help',
          },
        }}
      >
        Failing ×{count.toLocaleString()}
        <span className="ct-sr-only">: {hint}</span>
      </Badge>
    </Tooltip>
  );
}

function ScheduleState({ job }: { job: JobStateFields }) {
  if (!job.enabled) {
    return <HintBadge label="Disabled" hint={DISABLED_HINT} variant="outline" color="gray" />;
  }
  if (job.pausedReason !== null) {
    return (
      <HintBadge
        label="Paused"
        hint={`${job.pausedReason}. Resume the job to schedule runs again.`}
        color="orange"
      />
    );
  }
  if (isHeld(job)) {
    return (
      <HintBadge
        label="In workflow"
        hint="Runs as a step of a workflow, which holds its own trigger"
        color="signal"
      />
    );
  }
  if (job.upstreamJobIds.length > 0 || job.upstreamWorkflowIds.length > 0) {
    return <HintBadge label="Chained" hint="Runs after another job or workflow" color="signal" />;
  }
  if (job.workflowId !== null) {
    return <HintBadge label="In workflow" hint="Runs as a step of its workflow" color="signal" />;
  }
  if (job.eventSource !== null || EVENT_TRIGGERS.has(job.trigger.type)) {
    return <HintBadge label="On events" hint="Runs when an event arrives" color="signal" />;
  }
  if (job.trigger.type === 'manual') {
    return (
      <Badge variant="outline" color="gray" tt="none">
        Manual
      </Badge>
    );
  }
  if (job.schedule.nextFireAt === null) {
    return (
      <Badge variant="outline" color="gray" tt="none">
        Finished
      </Badge>
    );
  }

  return (
    <Badge variant="light" color="signal" tt="none">
      Scheduled
    </Badge>
  );
}
