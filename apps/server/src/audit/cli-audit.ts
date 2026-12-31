import {
  type AuditDraft,
  type AuditLog,
  type Logger,
  silentLogger,
  systemClock,
} from '@cloud-trigger/core';
import { AuditRecorder } from '@cloud-trigger/engine';

export const cliEntry = (
  entry: Pick<AuditDraft, 'action' | 'resource'> &
    Partial<Pick<AuditDraft, 'changes' | 'changesTruncated' | 'details'>>,
): AuditDraft => ({
  changes: [],
  changesTruncated: false,
  details: {},
  ...entry,
  actor: { kind: 'cli', id: null, name: 'Command line' },
  outcome: { status: 'succeeded' },
  origin: { source: 'cli', requestId: null, ip: null, userAgent: null },
});

export const cliAuditRecorder = (log: AuditLog, warn: (message: string) => void): AuditRecorder => {
  const logger: Logger = { ...silentLogger, error: (message) => warn(message) };

  return new AuditRecorder({ log, clock: systemClock, logger });
};
