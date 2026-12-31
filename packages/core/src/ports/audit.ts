import type {
  AuditActorKind,
  AuditEntry,
  AuditOutcomeStatus,
  AuditResourceType,
} from '../domain/audit.js';
import type { Page, PageRequest } from './common.js';

export interface AuditQuery extends PageRequest {
  readonly actorKind?: AuditActorKind | undefined;
  readonly actorId?: string | undefined;
  readonly action?: string | undefined;
  readonly resourceType?: AuditResourceType | undefined;
  readonly resourceId?: string | undefined;
  readonly outcome?: AuditOutcomeStatus | undefined;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
}

export interface AuditLog {
  record(entries: readonly AuditEntry[]): Promise<void>;
  list(query: AuditQuery): Promise<Page<AuditEntry>>;
}
