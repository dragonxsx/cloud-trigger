import { describe, expect, it } from 'vitest';

import { NODE_STATUS, nodeBorderColor } from './StepNode';

const LINE = 'var(--ct-line)';

describe('nodeBorderColor', () => {
  it('keeps steps that have not run quiet, approval gates included', () => {
    for (const status of ['pending', 'skipped', 'cancelled'] as const) {
      expect(nodeBorderColor({ issues: 0, status, approval: false })).toBe(LINE);
      expect(nodeBorderColor({ issues: 0, status, approval: true })).toBe(LINE);
    }
  });

  it('colours active and finished steps by status', () => {
    for (const status of ['queued', 'waiting_approval', 'succeeded', 'failed'] as const) {
      expect(nodeBorderColor({ issues: 0, status, approval: true })).toBe(
        NODE_STATUS[status].color,
      );
    }
  });

  it('marks approval gates and issues in the editor', () => {
    expect(nodeBorderColor({ issues: 0, status: undefined, approval: false })).toBe(LINE);
    expect(nodeBorderColor({ issues: 0, status: undefined, approval: true })).toBe(
      NODE_STATUS.waiting_approval.color,
    );
    expect(nodeBorderColor({ issues: 2, status: 'succeeded', approval: true })).toBe(
      NODE_STATUS.failed.color,
    );
  });
});
