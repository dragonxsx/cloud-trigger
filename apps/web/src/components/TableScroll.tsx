import { ScrollArea } from '@mantine/core';
import { useResizeObserver } from '@mantine/hooks';
import { type ReactNode, useState } from 'react';

import { scrollEdges } from '../lib/scroll-edges';

const SCROLLBAR_PX = 10;

export function TableScroll({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  const [viewportRef, viewport] = useResizeObserver<HTMLDivElement>();
  const [contentRef, content] = useResizeObserver<HTMLDivElement>();
  const [offset, setOffset] = useState(0);
  const { overflowing, scrolled, moreAfter } = scrollEdges({
    offset,
    viewport: viewport.width,
    content: content.width,
  });

  return (
    <div
      className="ct-table-scroll"
      {...(scrolled && { 'data-scrolled': true })}
      {...(moreAfter && { 'data-more': true })}
    >
      <ScrollArea
        type="auto"
        scrollbarSize={SCROLLBAR_PX}
        viewportRef={viewportRef}
        onScrollPositionChange={({ x }) => setOffset(x)}
        {...(overflowing && {
          viewportProps: { tabIndex: 0, role: 'region', 'aria-label': label },
        })}
      >
        <div ref={contentRef} style={{ paddingBottom: overflowing ? SCROLLBAR_PX + 2 : 0 }}>
          {children}
        </div>
      </ScrollArea>
    </div>
  );
}
