import { describe, expect, it } from 'vitest';

import { parseOrKeepReturnPath } from './router-provider';

const decodeTwice = (search: string) => () => ({
  params: { to: decodeURIComponent(new URLSearchParams(search).get('to') ?? '') },
});
const broken = () => {
  throw new TypeError('broken');
};
const parseAt = (search: string) =>
  parseOrKeepReturnPath(decodeTwice(search), { pathname: '/login', search });

describe('parseOrKeepReturnPath', () => {
  it('leaves an address Refine can parse alone', () => {
    expect(parseAt('?to=%2Fjobs')).toEqual({ params: { to: '/jobs' } });
  });

  it('keeps the return path when it holds a literal percent sign', () => {
    const to = '/jobs?filters[0][value]=50%';

    expect(parseAt(`?to=${encodeURIComponent(to)}`)).toEqual({
      pathname: '/login',
      params: { to },
    });
  });

  it('passes other errors on', () => {
    expect(() => parseOrKeepReturnPath(broken, { pathname: '/login', search: '' })).toThrow(
      'broken',
    );
  });
});
