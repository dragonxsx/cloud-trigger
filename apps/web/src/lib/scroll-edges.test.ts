import { describe, expect, it } from 'vitest';

import { scrollEdges } from './scroll-edges';

describe('scrollEdges', () => {
  it('reports nothing before the first measurement', () => {
    expect(scrollEdges({ offset: 0, viewport: 0, content: 0 })).toEqual({
      overflowing: false,
      scrolled: false,
      moreAfter: false,
    });
  });

  it('ignores sub-pixel overflow', () => {
    expect(scrollEdges({ offset: 0, viewport: 800, content: 800.6 }).overflowing).toBe(false);
  });

  it('shows more content at the start and none at the end', () => {
    expect(scrollEdges({ offset: 0, viewport: 390, content: 980 })).toEqual({
      overflowing: true,
      scrolled: false,
      moreAfter: true,
    });
    expect(scrollEdges({ offset: 589.5, viewport: 390, content: 980 })).toEqual({
      overflowing: true,
      scrolled: true,
      moreAfter: false,
    });
  });
});
