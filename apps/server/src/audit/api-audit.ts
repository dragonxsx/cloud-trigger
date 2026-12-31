import type { AuditMeta } from '@cloud-trigger/api-contract';
import {
  type AuditActor,
  type AuditDiff,
  type AuditDraft,
  type AuditEntry,
  type AuditOrigin,
  type AuditOutcome,
  type AuditResource,
  type Clock,
  type EngineMetrics,
  type User,
  SYSTEM_ACTOR,
  assertNever,
  noopEngineMetrics,
} from '@cloud-trigger/core';
import { z } from 'zod';

import type { Principal } from '../auth/authenticator.js';
import { AuditBudget } from './limits.js';
import { auditOutcomeOf } from './outcome.js';
import { requestOrigin } from './request-origin.js';

const ANONYMOUS_REJECTIONS_PER_MINUTE = 60;
const MINUTE_MS = 60_000;
const NO_CHANGES: AuditDiff = { changes: [], changesTruncated: false };

type Named = Partial<Pick<AuditResource, 'id' | 'name'>>;
type Details = AuditEntry['details'];

export interface AuditedChange {
  readonly resource?: Named;
  readonly changes?: AuditDiff;
  readonly details?: Details;
}

export interface FurtherChange extends AuditMeta, AuditedChange {}

export interface AuditFailure {
  readonly code: string;
  readonly message: string;
  readonly paths?: readonly string[];
}

export class AuditTrail {
  #actor: AuditActor | undefined;
  #resource: Named = {};
  #changes = NO_CHANGES;
  #details: Details = {};
  #outcome: AuditOutcome | undefined;
  #skipped = false;
  readonly #further: FurtherChange[] = [];

  get actor(): AuditActor | undefined {
    return this.#actor;
  }

  get resource(): Named {
    return this.#resource;
  }

  get changes(): AuditDiff {
    return this.#changes;
  }

  get details(): Details {
    return this.#details;
  }

  get outcome(): AuditOutcome | undefined {
    return this.#outcome;
  }

  get skipped(): boolean {
    return this.#skipped;
  }

  get further(): readonly FurtherChange[] {
    return this.#further;
  }

  actAs(actor: AuditActor): void {
    this.#actor = actor;
  }

  describe({ resource, changes, details }: AuditedChange): void {
    this.#resource = { ...this.#resource, ...resource };
    this.#changes = changes ?? this.#changes;
    this.#details = { ...this.#details, ...details };
  }

  succeeded(change: AuditedChange = {}): void {
    this.describe(change);
    this.#outcome = { status: 'succeeded' };
  }

  failed({ code, message, paths = [] }: AuditFailure, change: AuditedChange = {}): void {
    this.describe(change);
    this.#outcome = { status: 'failed', code, message, paths: [...paths] };
  }

  also(change: FurtherChange): void {
    this.#further.push(change);
  }

  skip(): void {
    this.#skipped = true;
  }
}

export interface AuditSink {
  readonly record: (...drafts: readonly AuditDraft[]) => Promise<void>;
}

export const silentAuditSink: AuditSink = { record: () => Promise.resolve() };

export interface AuditedCall {
  readonly meta: AuditMeta | undefined;
  readonly principal: Principal;
  readonly source: AuditOrigin['source'];
  readonly input: unknown;
  readonly targetField: 'id' | 'key' | undefined;
  readonly trail: AuditTrail;
}

const Target = z
  .object({
    id: z.string().max(100).optional().catch(undefined),
    key: z.string().max(100).optional().catch(undefined),
  })
  .catch({});

const targetOf = ({ input, targetField }: AuditedCall): string | null =>
  (targetField && Target.parse(input)[targetField]) ?? null;

export const userActor = (user: Pick<User, 'id' | 'username'>): AuditActor => ({
  kind: 'user',
  id: user.id,
  name: user.username,
});

export const auditActorOf = (principal: Principal): AuditActor => {
  switch (principal.via) {
    case 'local':
      return { kind: 'user', id: principal.userId ?? null, name: principal.name };
    case 'oidc':
      return { kind: 'oidc', id: principal.subject, name: principal.name };
    case 'api_key':
      return { kind: 'api_key', id: principal.apiKeyId ?? null, name: principal.name };
    case 'anonymous':
      return { kind: 'anonymous', id: null, name: 'Anonymous' };
    default:
      return assertNever(principal.via);
  }
};

export class ApiAudit {
  readonly #signIns = new AuditBudget(ANONYMOUS_REJECTIONS_PER_MINUTE, MINUTE_MS);
  readonly #others = new AuditBudget(ANONYMOUS_REJECTIONS_PER_MINUTE, MINUTE_MS);

  constructor(
    private readonly sink: AuditSink,
    private readonly clock: Clock,
    private readonly metrics: EngineMetrics = noopEngineMetrics,
  ) {}

  async observe<T>(call: AuditedCall, work: () => T | PromiseLike<T>): Promise<T> {
    const { meta } = call;
    if (meta === undefined) {
      return work();
    }
    let result: T;
    try {
      result = await work();
    } catch (error: unknown) {
      await this.#finish(call, meta, call.trail.outcome ?? auditOutcomeOf(error));
      throw error;
    }
    if (!call.trail.skipped) {
      await this.#finish(call, meta, call.trail.outcome ?? { status: 'succeeded' });
    }

    return result;
  }

  async #finish(call: AuditedCall, meta: AuditMeta, outcome: AuditOutcome): Promise<void> {
    const { trail } = call;
    const actor = trail.actor ?? auditActorOf(call.principal);
    const origin: AuditOrigin = { source: call.source, ...requestOrigin() };
    const draft = (change: FurtherChange, result: AuditOutcome): AuditDraft => ({
      actor,
      action: change.action,
      resource: {
        type: change.resourceType,
        id: change.resource?.id ?? null,
        name: change.resource?.name ?? null,
      },
      outcome: result,
      ...(change.changes ?? NO_CHANGES),
      details: change.details ?? {},
      origin,
    });
    const further = trail.further.map((change) => draft(change, { status: 'succeeded' }));
    const main = draft(
      {
        ...meta,
        resource: { id: targetOf(call), ...trail.resource },
        changes: trail.changes,
        details: trail.details,
      },
      outcome,
    );
    await this.sink.record(...further, ...this.#withinBudget(main));
  }

  #withinBudget(draft: AuditDraft): readonly AuditDraft[] {
    if (draft.actor.kind !== 'anonymous' || draft.outcome.status === 'succeeded') {
      return [draft];
    }
    const budget = draft.action === 'auth.sign_in' ? this.#signIns : this.#others;
    const verdict = budget.take(this.clock.now());
    if (verdict === 'allowed') {
      return [draft];
    }
    this.metrics.record({ kind: 'audit_suppressed' });

    return verdict === 'refused'
      ? []
      : [
          {
            ...draft,
            actor: SYSTEM_ACTOR,
            action: 'audit_log.suppressed',
            resource: { type: 'audit_log', id: null, name: null },
            outcome: { status: 'succeeded' },
            changes: [],
            details: {
              suppressed: draft.action === 'auth.sign_in' ? 'failed sign-ins' : 'rejected requests',
              limitPerMinute: budget.limit,
            },
            origin: { ...draft.origin, ip: null, userAgent: null, requestId: null },
          },
        ];
  }
}
