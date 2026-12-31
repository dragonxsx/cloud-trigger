export const HEADER_CLEARANCE_GAP = 12;

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const CONTROL_INSIDE_STEP =
  'button, [role="menu"], .react-flow__node-toolbar, .react-flow__handle, .ct-edge-actions';

interface Matchable {
  readonly closest: (selector: string) => unknown;
}

export const scrollOptions = (
  block: ScrollLogicalPosition,
  reducedMotion: boolean,
): ScrollIntoViewOptions => ({ block, behavior: reducedMotion ? 'auto' : 'smooth' });

export const isInsideControl = (target: Matchable): boolean =>
  target.closest(CONTROL_INSIDE_STEP) !== null;

export function revealPanel(element: Element | null, block: ScrollLogicalPosition): void {
  if (element === null) {
    return;
  }
  const options = scrollOptions(block, window.matchMedia(REDUCED_MOTION).matches);
  window.requestAnimationFrame(() => element.scrollIntoView(options));
}
