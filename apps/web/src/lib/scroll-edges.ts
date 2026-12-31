export interface ScrollEdges {
  readonly overflowing: boolean;
  readonly scrolled: boolean;
  readonly moreAfter: boolean;
}

const ROUNDING_PX = 1;

export const scrollEdges = ({
  offset,
  viewport,
  content,
}: {
  readonly offset: number;
  readonly viewport: number;
  readonly content: number;
}): ScrollEdges => {
  const hidden = content - viewport;
  const overflowing = viewport > 0 && hidden > ROUNDING_PX;

  return {
    overflowing,
    scrolled: overflowing && offset > ROUNDING_PX,
    moreAfter: overflowing && hidden - offset > ROUNDING_PX,
  };
};
