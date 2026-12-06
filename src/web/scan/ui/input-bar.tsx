import type { ReactNode } from 'react';
import { ModeToggle, type ScanMode } from './mode-toggle.tsx';
import './input-bar.css';

/**
 * The input bar: the camera-first scanner's bottom shell, `--bar-pad` above the real bottom inset
 * and joined to the result sheet above it. CF1 wires only what exists: the legacy slot holds the
 * dock strip and thumb row unchanged until CF2 and CF3 move them. The mode toggle stays hidden.
 */
export function InputBar({
  legacy,
  mode = 'check-in',
  onMode,
  canIdentify = false,
}: {
  legacy: ReactNode;
  mode?: ScanMode;
  onMode?: (mode: ScanMode) => void;
  canIdentify?: boolean;
}) {
  return (
    <div className="scan-input-bar" data-testid="scan-input-bar">
      <ModeToggle mode={mode} onMode={onMode ?? (() => undefined)} canIdentify={canIdentify} />
      <div className="scan-input-legacy">{legacy}</div>
    </div>
  );
}
