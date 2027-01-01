import { type FocusEvent, type MouseEvent, useState } from 'react';

export interface Hold<T> {
  readonly held: T | null;
  readonly replace: (next: T) => void;
  readonly release: () => void;
  readonly handlers: {
    readonly onMouseOver: () => void;
    readonly onMouseLeave: (event: MouseEvent<HTMLElement>) => void;
    readonly onFocus: () => void;
    readonly onBlur: (event: FocusEvent<HTMLElement>) => void;
  };
}

export function useHold<T extends object>(
  capture: (held: T | null) => T | null,
  pinned = false,
): Hold<T> {
  const [held, setHeld] = useState<T | null>(null);
  const hold = () => setHeld(capture);
  const release = () => setHeld(null);

  return {
    held,
    replace: (next) => setHeld(next),
    release,
    handlers: {
      onMouseOver: hold,
      onFocus: hold,
      onMouseLeave: (event) => {
        if (!pinned && !event.currentTarget.contains(document.activeElement)) {
          release();
        }
      },
      onBlur: (event) => {
        const next = event.relatedTarget;
        const inside = next instanceof Node && event.currentTarget.contains(next);
        if (!pinned && !inside && !event.currentTarget.matches(':hover')) {
          release();
        }
      },
    },
  };
}
