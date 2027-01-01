import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_SETTINGS_PLACEHOLDER, inheritedEnvironmentPlaceholder } from './environments';

vi.mock('./api', () => ({ client: {}, orpc: {} }));

describe('inheritedEnvironmentPlaceholder', () => {
  it('says a job without a group environment uses the default settings', () => {
    expect(inheritedEnvironmentPlaceholder(null, [])).toBe(DEFAULT_SETTINGS_PLACEHOLDER);
  });

  it('names the environment that comes from the group', () => {
    const environments = [{ key: 'prod', name: 'Production EU' }];
    expect(inheritedEnvironmentPlaceholder('prod', environments)).toBe(
      'From the group: Production EU (prod)',
    );
  });

  it('falls back to the key while environments load', () => {
    expect(inheritedEnvironmentPlaceholder('prod', [])).toBe('From the group: prod');
  });
});
