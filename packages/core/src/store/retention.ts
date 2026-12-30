export interface RetentionPolicy {
  readonly runDays: number;
  readonly metricsDays: number;
  readonly decisionDays: number;
  readonly auditDays: number | null;
}

export const DEFAULT_RETENTION: RetentionPolicy = {
  runDays: 30,
  metricsDays: 90,
  decisionDays: 14,
  auditDays: null,
};
