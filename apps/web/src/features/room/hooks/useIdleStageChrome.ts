import { useEffect, type RefObject } from 'react';

const IDLE_DELAY_MS = 2500;
// Anything in use keeps the overlays up: a hovered control, keyboard focus or an open menu.
const ENGAGED_SELECTOR = [
  '.stage-chrome:hover',
  '.stage-chrome :focus-visible',
  '.stage-chrome [aria-expanded="true"]:not(.stage-controls-toggle)',
].join(', ');

/** In fullscreen, marks the stage with `data-idle` so its overlays fade until the pointer moves. */
export function useIdleStageChrome(stageRef: RefObject<HTMLElement | null>, enabled: boolean): void {
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !enabled) return;
    let timer: ReturnType<typeof setTimeout>;
    const hide = (): void => {
      if (stage.querySelector(ENGAGED_SELECTOR)) timer = setTimeout(hide, IDLE_DELAY_MS);
      else stage.setAttribute('data-idle', '');
    };
    const reveal = (): void => {
      clearTimeout(timer);
      stage.removeAttribute('data-idle');
      timer = setTimeout(hide, IDLE_DELAY_MS);
    };
    const events = ['pointermove', 'pointerdown', 'keydown', 'focusin'] as const;
    events.forEach(event => document.addEventListener(event, reveal));
    reveal();
    return () => {
      clearTimeout(timer);
      stage.removeAttribute('data-idle');
      events.forEach(event => document.removeEventListener(event, reveal));
    };
  }, [stageRef, enabled]);
}
