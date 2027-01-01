import { createHash } from 'node:crypto';

import {
  type ConnectionRepository,
  type BoundTrigger,
  type Clock,
  type DomainError,
  type GroupRepository,
  type InboundRequest,
  type Job,
  JobId,
  type JobRepository,
  type Logger,
  MAX_EVENT_BODY_BYTES,
  type NotFoundError,
  type ProviderRegistry,
  type RateLimiter,
  type Result,
  type RunEvent,
  type RunId,
  type RunRepository,
  type SecretResolver,
  type TriggerRef,
  type Workflow,
  WorkflowId,
  type WorkflowRepository,
  type WorkflowRunId,
  err,
  isSchedulable,
  newPendingRun,
  newRunId,
  ok,
  startIdentity,
} from '@cloud-trigger/core';

import { loadTrigger } from './config-validation.js';
import { PolicyResolver } from './policies.js';
import type { WorkflowRuntime } from './workflow-runtime.js';

export interface EventIngestorDeps {
  readonly jobs: JobRepository;
  readonly runs: RunRepository;
  readonly registry: ProviderRegistry;
  readonly connections?: ConnectionRepository | undefined;
  readonly secrets: SecretResolver;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly groups?: GroupRepository | undefined;
  readonly rateLimiter?: RateLimiter | undefined;
  readonly defaultWebhookPerSecond?: number | undefined;
  readonly workflows: WorkflowRepository;
  readonly runtime: WorkflowRuntime;
}

export interface Ingested {
  readonly runId: RunId | null;
  readonly workflowRunId: WorkflowRunId | null;
  readonly duplicate: boolean;
}

export type JobPausedError = DomainError<'job_paused'>;
export type UnauthorizedError = DomainError<'unauthorized'>;
export type PayloadTooLargeError = DomainError<'payload_too_large'>;
export type RateLimitedError = DomainError<'rate_limited'> & {
  readonly retryAfterSeconds: number;
};
export type IngestError = NotFoundError | JobPausedError | PayloadTooLargeError;
export type WebhookError = IngestError | UnauthorizedError | RateLimitedError;

export const eventKey = (jobId: string, deliveryId: string) => `event:${jobId}:${deliveryId}`;

export const webhookRateLimitKey = (jobId: string) => `hook:${jobId}`;

const MAX_DELIVERY_ID = 200;
const normaliseDeliveryId = (id: string): string =>
  id.length <= MAX_DELIVERY_ID ? id : createHash('sha256').update(id).digest('hex');

const isTooLarge = (event: RunEvent): boolean =>
  Buffer.byteLength(event.body, 'utf8') > MAX_EVENT_BODY_BYTES;

const tooLarge: PayloadTooLargeError = {
  code: 'payload_too_large',
  message: `Event body exceeds ${MAX_EVENT_BODY_BYTES} bytes`,
};

interface WebhookReceiver {
  readonly identity: string;
  readonly source: string;
  readonly trigger: BoundTrigger;
  readonly ingest: (event: RunEvent) => Promise<Result<Ingested, IngestError>>;
}

export class EventIngestor {
  readonly #policies: PolicyResolver;

  constructor(private readonly deps: EventIngestorDeps) {
    this.#policies = new PolicyResolver(deps.groups, deps.clock);
  }

  async ingest(job: Job, event: RunEvent): Promise<Result<Ingested, IngestError>> {
    if (!isSchedulable(job)) {
      return err({ code: 'job_paused', message: `Job ${job.id} is paused or disabled` });
    }
    if (isTooLarge(event)) {
      return err(tooLarge);
    }
    const now = this.deps.clock.now();
    const { policy } = await this.#policies.resolve(job);
    const inserted = await this.deps.runs.insert(
      newPendingRun({
        id: newRunId(),
        job,
        reason: 'event',
        scheduledAt: now,
        idempotencyKey: eventKey(job.id, normaliseDeliveryId(event.id)),
        event,
        sla: policy.sla,
        now,
      }),
      { durableKey: true },
    );
    if (inserted.isErr()) {
      return ok({ runId: null, workflowRunId: null, duplicate: true });
    }
    this.deps.logger.info('Event run queued', {
      jobId: job.id,
      runId: inserted.value.id,
      source: event.source,
    });

    return ok({ runId: inserted.value.id, workflowRunId: null, duplicate: false });
  }

  async ingestForWorkflow(
    workflow: Workflow,
    event: RunEvent,
  ): Promise<Result<Ingested, IngestError>> {
    if (!workflow.enabled) {
      return err({ code: 'job_paused', message: `Workflow ${workflow.id} is disabled` });
    }
    if (isTooLarge(event)) {
      return err(tooLarge);
    }
    const run = await this.deps.runtime.start(
      workflow,
      {
        reason: 'event',
        idempotencyKey: eventKey(startIdentity(workflow), normaliseDeliveryId(event.id)),
        event,
      },
      { durableKey: true },
    );

    return ok({ runId: null, workflowRunId: run?.id ?? null, duplicate: run === undefined });
  }

  async #bindTrigger(
    trigger: TriggerRef,
    environment: string | null,
  ): Promise<BoundTrigger | undefined> {
    const bound = await loadTrigger(
      this.deps.registry,
      this.deps.connections,
      { trigger },
      environment,
    );

    return bound.isOk() ? bound.value : undefined;
  }

  async #jobReceiver(job: Job): Promise<WebhookReceiver | undefined> {
    const trigger = await this.#bindTrigger(job.trigger, await this.#policies.environment(job));

    return trigger?.inbound
      ? {
          identity: job.id,
          source: job.trigger.type,
          trigger,
          ingest: (event) => this.ingest(job, event),
        }
      : undefined;
  }

  async #workflowReceiver(workflow: Workflow): Promise<WebhookReceiver | undefined> {
    const { schedule } = workflow;
    const trigger = schedule && (await this.#bindTrigger(schedule, workflow.environment));

    return schedule && trigger?.inbound
      ? {
          identity: startIdentity(workflow),
          source: schedule.type,
          trigger,
          ingest: (event) => this.ingestForWorkflow(workflow, event),
        }
      : undefined;
  }

  async #receiver(id: string): Promise<WebhookReceiver | undefined> {
    const jobId = JobId.parse(id);
    const job = await this.deps.jobs.get(jobId);
    const direct = job && (await this.#jobReceiver(job));
    if (direct) {
      return direct;
    }
    const workflow =
      (await this.deps.workflows.findByExpandedFrom(jobId)) ??
      (await this.deps.workflows.get(WorkflowId.parse(id)));

    return workflow && this.#workflowReceiver(workflow);
  }

  async receiveWebhook(
    id: JobId | WorkflowId,
    request: Omit<InboundRequest, 'receivedAt'>,
  ): Promise<Result<Ingested, WebhookError>> {
    const notFound: NotFoundError = { code: 'not_found', message: 'No webhook at this address' };
    const receiver = await this.#receiver(id);
    if (!receiver?.trigger.inbound) {
      return err(notFound);
    }
    const receivedAt = this.deps.clock.now();
    const verdict = await receiver.trigger.inbound(
      { ...request, receivedAt },
      { secrets: this.deps.secrets, now: receivedAt },
    );
    if (!verdict.accepted) {
      return verdict.reason === 'unauthorized'
        ? err(notFound)
        : err({ code: 'unauthorized', message: 'Invalid webhook signature' });
    }
    const perSecond = verdict.perSecond ?? this.deps.defaultWebhookPerSecond;
    if (perSecond !== undefined && this.deps.rateLimiter) {
      const acquired = await this.deps.rateLimiter.tryAcquire(
        webhookRateLimitKey(receiver.identity),
        { perSecond },
        receivedAt,
      );
      if (!acquired.ok) {
        return err({
          code: 'rate_limited',
          message: 'Too many webhook deliveries',
          retryAfterSeconds: Math.max(
            1,
            Math.ceil((acquired.retryAt.getTime() - receivedAt.getTime()) / 1000),
          ),
        });
      }
    }

    return receiver.ingest({
      kind: 'webhook',
      source: receiver.source,
      id: verdict.deliveryId,
      body: request.body,
      headers: { ...request.headers },
      receivedAt,
    });
  }
}
