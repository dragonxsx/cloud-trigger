import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

import {
  type BoundEventSource,
  type Clock,
  type ConnectionCatalog,
  type ConnectionRepository,
  type EventSourceLeases,
  type GroupRepository,
  type JobRepository,
  type Logger,
  type NotFoundError,
  type ProviderRegistry,
  type Result,
  type RunEvent,
  type SecretResolver,
  type SourceMessage,
  type TriggerRef,
  type WorkflowRepository,
  err,
  inEnvironment,
  isSchedulable,
  startIdentity,
} from '@cloud-trigger/core';

import { bindTrigger, loadConnections } from './config-validation.js';
import type { EventIngestor, IngestError } from './event-ingestor.js';
import { PollingLoop } from './loop.js';
import { PolicyResolver } from './policies.js';

export interface ConsumerSupervisorDeps {
  readonly jobs: JobRepository;
  readonly workflows: WorkflowRepository;
  readonly eventSources: EventSourceLeases;
  readonly registry: ProviderRegistry;
  readonly connections?: ConnectionRepository | undefined;
  readonly groups?: GroupRepository | undefined;
  readonly secrets: SecretResolver;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly ingestor: EventIngestor;
}

export interface ConsumerSupervisorOptions {
  readonly ownerId: string;
  readonly intervalMs: number;
  readonly leaseMs: number;
  readonly restartDelayMs: number;
  readonly maxRestartDelayMs?: number;
}

interface Subscription {
  readonly fingerprint: string;
  readonly exclusive: boolean;
  readonly controller: AbortController;
  readonly done: Promise<void>;
}

export const eventSourceLeaseKey = (jobId: string) => `source:${jobId}`;

interface EventStarter {
  readonly id: string;
  readonly revision: string;
  readonly trigger: TriggerRef;
  readonly environment: string | null;
  readonly deliver: (event: RunEvent) => Promise<Result<unknown, IngestError>>;
}

const subscriptionFingerprint = (starter: EventStarter, catalog: ConnectionCatalog): string => {
  const key = starter.trigger.connection?.key;
  const connection = key === undefined ? undefined : catalog.get(key);

  return `${starter.revision}:${connection?.version ?? 0}:${starter.environment ?? ''}`;
};

const moved = (what: string, id: string): NotFoundError => ({
  code: 'not_found',
  message: `${what} ${id} no longer starts from this source`,
});

export class ConsumerSupervisor {
  readonly #loop: PollingLoop;
  readonly #subscriptions = new Map<string, Subscription>();
  readonly #policies: PolicyResolver;

  constructor(
    private readonly deps: ConsumerSupervisorDeps,
    private readonly options: ConsumerSupervisorOptions,
  ) {
    this.#policies = new PolicyResolver(deps.groups, deps.clock);
    this.#loop = new PollingLoop(
      'consumer-supervisor',
      options.intervalMs,
      async () => {
        await this.tick();

        return false;
      },
      deps.logger,
    );
  }

  get activeSubscriptions(): readonly string[] {
    return [...this.#subscriptions.keys()];
  }

  start(): void {
    this.#loop.start();
  }

  async stop(): Promise<void> {
    await this.#loop.stop();
    await Promise.all([...this.#subscriptions.keys()].map((jobId) => this.#unsubscribe(jobId)));
  }

  async #jobStarters(): Promise<EventStarter[]> {
    const jobs = (await this.deps.jobs.findEventSourced()).filter(isSchedulable);

    return Promise.all(
      jobs.map(async (job) => ({
        id: job.id,
        revision: `job:${job.version}`,
        trigger: job.trigger,
        environment: await this.#policies.environment(job),
        deliver: async (event: RunEvent) => {
          const current = await this.deps.jobs.get(job.id);

          return current && isDeepStrictEqual(current.trigger, job.trigger)
            ? this.deps.ingestor.ingest(current, event)
            : err(moved('Job', job.id));
        },
      })),
    );
  }

  async #workflowStarters(): Promise<EventStarter[]> {
    const workflows = await this.deps.workflows.findEventSourced();

    return workflows.flatMap((workflow): EventStarter[] => {
      const { schedule } = workflow;

      return workflow.enabled && schedule !== null
        ? [
            {
              id: startIdentity(workflow),
              revision: `workflow:${workflow.version}`,
              trigger: schedule,
              environment: workflow.environment,
              deliver: async (event) => {
                const current = await this.deps.workflows.get(workflow.id);

                return current && isDeepStrictEqual(current.schedule, schedule)
                  ? this.deps.ingestor.ingestForWorkflow(current, event)
                  : err(moved('Workflow', workflow.id));
              },
            },
          ]
        : [];
    });
  }

  async tick(): Promise<void> {
    const starters = [...(await this.#jobStarters()), ...(await this.#workflowStarters())];
    const base = await loadConnections(
      this.deps.connections,
      starters.flatMap(({ trigger }) => (trigger.connection ? [trigger.connection] : [])),
      null,
    );
    const wanted = new Set<string>();
    for (const starter of starters) {
      const catalog = inEnvironment(base, starter.environment);
      const source = this.#sourceOf(starter, catalog);
      if (!source) {
        continue;
      }
      if (source.exclusive && !(await this.#holdLease(starter.id))) {
        continue;
      }
      wanted.add(starter.id);
      const fingerprint = subscriptionFingerprint(starter, catalog);
      const current = this.#subscriptions.get(starter.id);
      if (current?.fingerprint === fingerprint) {
        continue;
      }
      if (current) {
        await this.#unsubscribe(starter.id);
      }
      this.#subscribe(starter, source, fingerprint);
    }
    for (const jobId of this.#subscriptions.keys()) {
      if (!wanted.has(jobId)) {
        await this.#unsubscribe(jobId);
      }
    }
  }

  #sourceOf(starter: EventStarter, catalog: ConnectionCatalog): BoundEventSource | undefined {
    const bound = bindTrigger(this.deps.registry, starter, catalog);
    if (bound.isErr()) {
      this.deps.logger.warn('Cannot bind event source', { jobId: starter.id, err: bound.error });

      return undefined;
    }

    return bound.value.source;
  }

  #holdLease(id: string): Promise<boolean> {
    return this.deps.eventSources.claim({
      key: eventSourceLeaseKey(id),
      ownerId: this.options.ownerId,
      now: this.deps.clock.now(),
      leaseMs: this.options.leaseMs,
    });
  }

  #subscribe(starter: EventStarter, source: BoundEventSource, fingerprint: string): void {
    const controller = new AbortController();
    const done = this.#consume(starter, source, controller.signal);
    this.#subscriptions.set(starter.id, {
      fingerprint,
      exclusive: source.exclusive,
      controller,
      done,
    });
    this.deps.logger.info('Event source subscribed', {
      jobId: starter.id,
      type: starter.trigger.type,
      connection: starter.trigger.connection?.key,
    });
  }

  async #unsubscribe(jobId: string): Promise<void> {
    const subscription = this.#subscriptions.get(jobId);
    if (!subscription) {
      return;
    }
    this.#subscriptions.delete(jobId);
    subscription.controller.abort();
    await subscription.done;
    if (subscription.exclusive) {
      await this.deps.eventSources
        .release({ key: eventSourceLeaseKey(jobId), ownerId: this.options.ownerId })
        .catch((error: unknown) => {
          this.deps.logger.warn('Lease release failed', { jobId, err: error });
        });
    }
    this.deps.logger.info('Event source unsubscribed', { jobId });
  }

  async #consume(
    starter: EventStarter,
    source: BoundEventSource,
    signal: AbortSignal,
  ): Promise<void> {
    const emit = async (message: SourceMessage): Promise<void> => {
      const ingested = await starter.deliver({
        kind: 'message',
        source: starter.trigger.type,
        id: message.id,
        body: message.body,
        headers: { ...message.headers },
        receivedAt: this.deps.clock.now(),
      });
      if (ingested.isErr()) {
        throw new Error(ingested.error.message);
      }
    };
    let delay = this.options.restartDelayMs;
    while (!signal.aborted) {
      try {
        await source.subscribe({ signal, secrets: this.deps.secrets, jobId: starter.id, emit });
        delay = this.options.restartDelayMs;
      } catch (error: unknown) {
        if (signal.aborted) {
          return;
        }
        this.deps.logger.warn('Event source failed; restarting', {
          jobId: starter.id,
          err: error,
          delayMs: delay,
        });
      }
      await sleep(delay, undefined, { signal }).catch(() => undefined);
      delay = Math.min(delay * 2, this.options.maxRestartDelayMs ?? 60_000);
    }
  }
}
