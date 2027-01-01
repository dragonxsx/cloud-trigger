import { describe, expect, it } from 'vitest';

import {
  blankJob,
  changedPanels,
  detailsSummary,
  jobValidator,
  notificationsSummary,
  panelsWithErrors,
  payloadSummary,
  reliabilitySummary,
} from './job-values';

const TARGET = {
  kind: 'target' as const,
  type: 'http',
  displayName: 'HTTP request',
  description: '',
  extractsConnection: false,
  configSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
};
const BILLING = { name: 'Billing', defaultNotifications: [{}] };

describe('jobValidator', () => {
  it('reports the name and the prefilled address together', () => {
    expect(jobValidator([TARGET])(blankJob)).toEqual({
      name: 'Required',
      'target.config.url': 'Enter a full URL, e.g. https://example.com',
    });
  });
});

describe('panelsWithErrors', () => {
  it('maps errors to the panel that shows the field', () => {
    expect(
      panelsWithErrors({
        groupId: 'gone',
        'tags.0': 'too long',
        'input.config.value': 'Required',
        'notifications.0.on': 'Pick at least one event',
        'trigger.jitterMs': 'too big',
      }),
    ).toEqual(['details', 'payload', 'notifications', 'reliability']);
    expect(panelsWithErrors({ 'policy.retry.maxAttempts': 'too big' })).toEqual(['reliability']);
  });

  it('ignores fields that are always visible and cleared errors', () => {
    expect(
      panelsWithErrors({ name: 'Required', 'target.config.url': 'bad', description: null }),
    ).toEqual([]);
  });
});

describe('changedPanels', () => {
  it('opens nothing for a job with the defaults', () => {
    expect(changedPanels(blankJob)).toEqual([]);
    expect(changedPanels({ ...blankJob, policy: { retry: undefined, sla: {} } })).toEqual([]);
  });

  it('opens the sections that differ from the defaults', () => {
    expect(changedPanels({ ...blankJob, enabled: false })).toEqual(['details']);
    expect(changedPanels({ ...blankJob, input: { type: 'event', config: {} } })).toEqual([
      'payload',
    ]);
    expect(changedPanels({ ...blankJob, policy: { timeoutMs: 1000 } })).toEqual(['reliability']);
    expect(changedPanels({ ...blankJob, trigger: { ...blankJob.trigger, jitterMs: 5 } })).toEqual([
      'reliability',
    ]);
  });
});

describe('panel summaries', () => {
  it('describes the details', () => {
    expect(detailsSummary(blankJob, undefined, undefined)).toBe('No group, environment or tags');
    expect(
      detailsSummary(
        { description: 'x', tags: ['a', 'b'], enabled: false, environment: 'prod' },
        'Billing',
        'Production',
      ),
    ).toBe('Disabled · Billing · Production · 2 tags · has a description');
  });

  it('describes the payload', () => {
    expect(payloadSummary(blankJob.input, 'Static')).toBe('No payload');
    expect(payloadSummary({ type: 'static', config: { format: 'json' } }, 'Static')).toBe(
      'Fixed JSON payload',
    );
    expect(payloadSummary({ type: 'template', config: {} }, 'Template')).toBe('Template');
  });

  it('counts own and inherited notifications', () => {
    expect(notificationsSummary(0, undefined)).toBe('No notifications');
    expect(notificationsSummary(2, BILLING)).toBe('2 notifications · 1 from the Billing group');
  });

  it('says where the reliability settings come from', () => {
    expect(reliabilitySummary({}, 0, undefined)).toBe('Default settings');
    expect(reliabilitySummary({}, 0, 'Billing')).toBe('Inherits from the Billing group');
    expect(reliabilitySummary({ timeoutMs: 1000, retry: { maxAttempts: 2 } }, 5000, 'B')).toBe(
      '2 settings changed · random delay up to 5s',
    );
  });
});
