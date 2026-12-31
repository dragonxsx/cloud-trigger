import { useEffect, useRef } from 'react';

const focusIsInMenu = (): boolean =>
  document.activeElement !== null && document.activeElement.closest('[role="menu"]') !== null;

export function useEscapeToClose(open: boolean, close: () => void): void {
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (open) {
      opener.current = document.activeElement;
    }
  }, [open]);
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const closeFirst = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.stopPropagation();
      const back = focusIsInMenu() ? opener.current : null;
      close();
      if (back instanceof HTMLElement) {
        back.focus({ preventScroll: true });
      }
    };
    window.addEventListener('keydown', closeFirst, true);

    return () => window.removeEventListener('keydown', closeFirst, true);
  }, [open, close]);
}
