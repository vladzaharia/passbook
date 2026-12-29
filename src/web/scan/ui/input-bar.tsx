import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { ModeToggle, type ScanMode } from './mode-toggle.tsx';
import './input-bar.css';

/**
 * The input bar: the camera-first scanner's bottom shell, `--bar-pad` above the real bottom inset
 * and joined to the result sheet above it. Controls (camera, NFC, type, reader) sit at the start,
 * the door's extras (torch, direction, Accepted passes, Who's in) at the end. Actions never live
 * here: they belong to the result sheet.
 */
export function InputBar({
  controls,
  extras,
  callManager,
  mode = 'check-in',
  onMode,
  canIdentify = false,
  inert = false,
}: {
  controls?: ReactNode;
  extras?: ReactNode;
  /** Call manager: the round button before the toggle, and its status tab. */
  callManager?: ReactNode;
  mode?: ScanMode;
  onMode?: (mode: ScanMode) => void;
  canIdentify?: boolean;
  /** Keying: the bar stays in place but nothing in it can be focused or tapped. */
  inert?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = ref.current;
    const shell = bar?.closest<HTMLElement>('.scan-shell');
    if (!bar || !shell || typeof ResizeObserver === 'undefined') return;
    // Content excludes padding and the device inset. The sheet uses both, exactly once.
    const reserve = (height: number) => {
      if (height > 0) shell.style.setProperty('--bar-content-h', `${height}px`);
    };
    const css = getComputedStyle(bar);
    reserve(
      bar.clientHeight - Number.parseFloat(css.paddingTop) - Number.parseFloat(css.paddingBottom),
    );
    // Changing the dock also resizes the observed sheet. Write outside the observer delivery.
    let frame: number | undefined;
    const size = new ResizeObserver(([entry]) => {
      if (!entry) return;
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = undefined;
        reserve(entry.contentRect.height);
      });
    });
    size.observe(bar);
    return () => {
      size.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      shell.style.removeProperty('--bar-content-h');
    };
  }, []);
  return (
    <div
      ref={ref}
      className="scan-input-bar"
      data-testid="scan-input-bar"
      {...(inert ? { inert: true, 'data-inert': '' } : {})}
    >
      {controls}
      <div className="scan-bar-extras">{extras}</div>
      <div className="scan-bar-end">
        {callManager}
        <ModeToggle mode={mode} onMode={onMode ?? (() => undefined)} canIdentify={canIdentify} />
      </div>
    </div>
  );
}
