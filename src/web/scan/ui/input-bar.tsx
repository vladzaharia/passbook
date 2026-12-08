import type { ReactNode } from 'react';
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
  return (
    <div
      className="scan-input-bar"
      data-testid="scan-input-bar"
      {...(inert ? { inert: true, 'data-inert': '' } : {})}
    >
      {controls}
      <div className="scan-bar-extras">{extras}</div>
      {callManager}
      <ModeToggle mode={mode} onMode={onMode ?? (() => undefined)} canIdentify={canIdentify} />
    </div>
  );
}
