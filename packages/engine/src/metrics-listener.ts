import {
  type FinishedRun,
  type Job,
  type RunAnalytics,
  type SkippedRun,
  clipText,
} from '@cloud-trigger/core';

import type { RunLifecycleListener } from './lifecycle.js';

const MAX_ERROR_MESSAGE_LENGTH = 300;

export class AnalyticsListener implements RunLifecycleListener {
  constructor(private readonly analytics: RunAnalytics) {}

  async onRunFinished(run: FinishedRun | SkippedRun, job: Job | undefined): Promise<void> {
    const result = run.status === 'skipped' ? null : run.result;
    const message = result?.error?.message;
    await this.analytics.record({
      ts: run.finishedAt,
      jobId: run.jobId,
      status: run.status,
      durationMs: result?.durationMs ?? null,
      statusCode: result?.statusCode ?? null,
      targetType: job?.target.type ?? 'unknown',
      attempts: run.attempts.length,
      late: run.late,
      errorCode: result?.error?.code ?? null,
      errorMessage: message === undefined ? null : clipText(message, MAX_ERROR_MESSAGE_LENGTH),
    });
  }
}
