import { describe, expect, it } from 'vitest';

import { shortcutList } from './shortcuts';

describe('shortcutList', () => {
  it('names the modifier key of the platform and nothing else changes', () => {
    const mac = shortcutList('Cmd');
    const other = shortcutList('Ctrl');

    expect(mac.map(([keys]) => keys)).toContain('Cmd Shift Z');
    expect(mac.some(([keys]) => keys.includes('Ctrl'))).toBe(false);
    expect(mac.map(([keys, action]) => [keys.replace('Cmd', 'Ctrl'), action])).toEqual(other);
  });
});
