import { describe, expect, it } from 'vitest';

import { returnPath } from './return-path';

describe('returnPath', () => {
  it('keeps a path inside the app with its query', () => {
    expect(returnPath('/jobs?state=paused#list')).toBe('/jobs?state=paused#list');
  });

  it('rejects anything that leaves the app', () => {
    for (const target of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      'javascript:alert(1)',
      undefined,
      ['/jobs'],
    ]) {
      expect(returnPath(target)).toBeUndefined();
    }
  });
});
