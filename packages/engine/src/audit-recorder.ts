import {
  type AuditDraft,
  AuditEntry,
  type AuditLog,
  type AuditOutcome,
  type Clock,
  ENGINE_ORIGIN,
  type EngineMetrics,
  type Job,
  type Logger,
  SYSTEM_ACTOR,
  clipText,
  isRecord,
  noopEngineMetrics,
  stableJson,
  storableJson,
  newAuditEntryId,
} from '@cloud-trigger/core';
import { z } from 'zod';

const LIMITS = {
  id: 200,
  name: 200,
  message: 500,
  userAgent: 256,
  path: 200,
  paths: 50,
  details: 16_000,
  detail: 2_000,
} as const;

const JsonRecord = z.record(z.string(), z.unknown());

const clipOptional = (text: string | null, length: number): string | null =>
  text === null ? null : clipText(text, length);

const clipOutcome = (outcome: AuditOutcome): AuditOutcome =>
  outcome.status === 'succeeded'
    ? outcome
    : {
        ...outcome,
        message: clipText(outcome.message, LIMITS.message),
        paths: outcome.paths.slice(0, LIMITS.paths).map((path) => clipText(path, LIMITS.path)),
      };

const detailsFit = (details: unknown): boolean => JSON.stringify(details).length <= LIMITS.details;

const clipMembers = (value: unknown, depth: number): unknown => {
  if (isRecord(value) && depth > 0) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, clipMembers(item, depth - 1)]),
    );
  }
  const text = typeof value === 'string' ? value : stableJson(value);

  return text.length <= LIMITS.detail ? value : clipText(text, LIMITS.detail);
};

const clipDetails = (details: AuditEntry['details']): AuditEntry['details'] => {
  if (detailsFit(details)) {
    return details;
  }
  const clipped = { ...JsonRecord.parse(clipMembers(details, 2)), truncated: true };

  return detailsFit(clipped) ? clipped : { truncated: true };
};

const bounded = (draft: AuditDraft): AuditDraft => ({
  ...draft,
  actor: {
    ...draft.actor,
    id: clipOptional(draft.actor.id, LIMITS.id),
    name: clipText(draft.actor.name, LIMITS.name),
  },
  resource: {
    ...draft.resource,
    id: clipOptional(draft.resource.id, LIMITS.id),
    name: clipOptional(draft.resource.name, LIMITS.name),
  },
  outcome: clipOutcome(draft.outcome),
  details: clipDetails(draft.details),
  origin: {
    ...draft.origin,
    userAgent: clipOptional(draft.origin.userAgent, LIMITS.userAgent),
  },
});

export interface AuditRecorderDeps {
  readonly log: AuditLog;
  readonly clock: Clock;
  readonly logger: Logger;
  readonly metrics?: EngineMetrics | undefined;
}

export class AuditRecorder {
  readonly #metrics: EngineMetrics;
  #seq = 0;

  constructor(private readonly deps: AuditRecorderDeps) {
    this.#metrics = deps.metrics ?? noopEngineMetrics;
  }

  async record(...drafts: readonly AuditDraft[]): Promise<void> {
    if (drafts.length === 0) {
      return;
    }
    try {
      const at = this.deps.clock.now();
      await this.deps.log.record(
        drafts.map((draft) =>
          AuditEntry.parse({
            ...JsonRecord.parse(storableJson(bounded(draft))),
            id: newAuditEntryId(at, this.#seq++),
            at,
          }),
        ),
      );
    } catch (error: unknown) {
      this.#metrics.record({ kind: 'audit_write_failed', count: drafts.length });
      this.deps.logger.error('Could not write to the audit log', {
        actions: drafts.map((draft) => draft.action),
        resources: drafts.map((draft) => draft.resource.id),
        err: error,
      });
    }
  }
}

export const autoPauseEntry = (
  job: Pick<Job, 'id' | 'name'>,
  pausedReason: string,
  details: { readonly cause: 'consecutive_failures' | 'invalid_configuration' } & Record<
    string,
    unknown
  >,
): AuditDraft => ({
  actor: SYSTEM_ACTOR,
  action: 'job.auto_pause',
  resource: { type: 'job', id: job.id, name: job.name },
  outcome: { status: 'succeeded' },
  changes: [{ path: 'pausedReason', before: null, after: pausedReason }],
  changesTruncated: false,
  details,
  origin: ENGINE_ORIGIN,
});
