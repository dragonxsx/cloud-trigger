import {
  type JobSpecInput,
  JobSpec,
  ProviderRegistry,
  createJob,
  newJobId,
} from '@cloud-trigger/core';
import { builtinProviders } from '@cloud-trigger/providers-builtin';
import { describe, expect, it } from 'vitest';

import { JobRedactor } from '../src/api/shared/redaction.js';

const redactor = new JobRedactor(new ProviderRegistry().use(builtinProviders));
const rule = (team: string): NonNullable<JobSpecInput['notifications']>[number] => ({
  on: ['failure'],
  notifier: {
    type: 'webhook',
    config: {
      url: `https://${team}.example.com`,
      secretHeaders: { authorization: `${team}-token` },
    },
  },
});
const job = createJob({
  id: newJobId(),
  spec: JobSpec.parse({
    name: 'notifies',
    trigger: { type: 'manual', config: {} },
    target: { type: 'http', config: { url: 'https://example.com' } },
    notifications: [rule('a'), rule('b')],
  }),
  nextFireAt: null,
  now: new Date(),
});
const shown = JobSpec.parse(redactor.redact(job));
const secrets = (spec: JobSpec) =>
  spec.notifications.map(
    ({ notifier }) => JSON.stringify(notifier.config).match(/\w+-token|\*+/)?.[0],
  );

const twin = (on: 'success' | 'failure', token: string) => ({
  on: [on],
  notifier: {
    type: 'webhook',
    config: { url: 'https://x.example.com', secretHeaders: { authorization: token } },
  },
});

describe('restoring redacted notification secrets', () => {
  it('follows a rule that moved instead of its position', () => {
    const [first, second] = shown.notifications;
    if (!first || !second) {
      throw new Error('expected two rules');
    }
    const restore = (notifications: JobSpec['notifications']) =>
      secrets(redactor.restore({ ...shown, notifications }, job));
    expect(restore([first, second])).toEqual(['a-token', 'b-token']);
    expect(restore([second])).toEqual(['b-token']);
    expect(restore([second, first])).toEqual(['b-token', 'a-token']);
  });

  it('keeps the secret of a rule edited in place, and never borrows another one', () => {
    const [first, second] = shown.notifications;
    if (!first || !second) {
      throw new Error('expected two rules');
    }
    const edited = {
      ...second,
      notifier: {
        ...second.notifier,
        config: { url: 'https://new.example.com', secretHeaders: { authorization: '***' } },
      },
    };
    const restore = (notifications: JobSpec['notifications']) =>
      secrets(redactor.restore({ ...shown, notifications }, job));
    expect(restore([first, edited])).toEqual(['a-token', 'b-token']);
    expect(restore([edited])).toEqual(['***']);
  });

  it('tells rules apart that only differ in their events and their secret', () => {
    const stored = createJob({
      id: newJobId(),
      spec: JobSpec.parse({
        ...job,
        notifications: [twin('success', 'a-token'), twin('failure', 'b-token')],
      }),
      nextFireAt: null,
      now: new Date(),
    });
    const view = JobSpec.parse(redactor.redact(stored));
    const restore = (notifications: JobSpec['notifications']) =>
      secrets(redactor.restore({ ...view, notifications }, stored));
    expect(restore(view.notifications)).toEqual(['a-token', 'b-token']);
    expect(restore(view.notifications.slice(1))).toEqual(['b-token']);
    expect(restore(view.notifications.toReversed())).toEqual(['b-token', 'a-token']);
  });
});
