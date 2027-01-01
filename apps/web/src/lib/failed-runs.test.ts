import { describe, expect, it } from 'vitest';

import { triageBadge } from './failed-runs';

describe('triageBadge', () => {
  it('shows nothing while the count is unknown or zero', () => {
    expect(triageBadge(undefined)).toBeUndefined();
    expect(triageBadge(0)).toBeUndefined();
  });

  it('shows counts up to 99', () => {
    expect(triageBadge(1)).toEqual({ short: '1', full: '1 to triage' });
    expect(triageBadge(99)).toEqual({ short: '99', full: '99 to triage' });
  });

  it('caps the short label and keeps the exact count in the full one', () => {
    expect(triageBadge(100)).toEqual({ short: '99+', full: '100 to triage' });
    expect(triageBadge(1_234)).toEqual({ short: '99+', full: '1,234 to triage' });
  });
});
