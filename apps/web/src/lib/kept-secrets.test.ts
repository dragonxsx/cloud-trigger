import { describe, expect, it } from 'vitest';

import { holdsKeptSecret } from './kept-secrets';

const spec = { trigger: { config: { token: '***', signing: { secret: '***' }, name: 'orders' } } };

describe('holdsKeptSecret', () => {
  it('finds a redacted value the server keeps on save', () => {
    expect(holdsKeptSecret(spec, 'trigger.config.token')).toBe(true);
    expect(holdsKeptSecret(spec, 'trigger.config.signing.secret')).toBe(true);
  });

  it('ignores typed values and unknown paths', () => {
    expect(holdsKeptSecret(spec, 'trigger.config.name')).toBe(false);
    expect(holdsKeptSecret(spec, 'trigger.config.missing.deep')).toBe(false);
    expect(holdsKeptSecret(spec, '')).toBe(false);
  });
});
