import { describe, expect, it } from 'vitest';

import { revealLabel } from './reveal-label';

describe('revealLabel', () => {
  it('names the field and the next action', () => {
    expect(revealLabel('New password', false)).toBe('Show new password');
    expect(revealLabel('New password', true)).toBe('Hide new password');
  });

  it('keeps acronyms', () => {
    expect(revealLabel('API key', false)).toBe('Show API key');
  });
});
