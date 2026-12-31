import { describe, expect, it } from 'vitest';

import { isInsideControl, scrollOptions } from './reveal';

const insideOnly = (match: string) => ({
  closest: (selector: string) => (selector.split(', ').includes(match) ? {} : null),
});

describe('scrollOptions', () => {
  it('animates only when motion is welcome', () => {
    expect(scrollOptions('start', false)).toEqual({ block: 'start', behavior: 'smooth' });
    expect(scrollOptions('nearest', true)).toEqual({ block: 'nearest', behavior: 'auto' });
  });
});

describe('isInsideControl', () => {
  it('recognises buttons, menus, the step toolbar and connection handles', () => {
    for (const match of [
      'button',
      '[role="menu"]',
      '.react-flow__node-toolbar',
      '.react-flow__handle',
    ]) {
      expect(isInsideControl(insideOnly(match))).toBe(true);
    }
  });

  it('accepts the rest of a step', () => {
    expect(isInsideControl(insideOnly('.react-flow__node'))).toBe(false);
  });
});
