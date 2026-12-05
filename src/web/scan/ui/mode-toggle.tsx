import { ScanLine, ScanSearch } from 'lucide-react';

export type ScanMode = 'check-in' | 'look-up';

/**
 * Two round toggles in the input bar: Check in (the camera reads) and Look up (the roster search).
 * Hidden until the identify contract lands (`canIdentify`); CF2 wires the behaviour.
 */
export function ModeToggle({
  mode,
  onMode,
  canIdentify = false,
}: {
  mode: ScanMode;
  onMode: (mode: ScanMode) => void;
  canIdentify?: boolean;
}) {
  if (!canIdentify) return null;
  return (
    <fieldset aria-label="Mode" className="scan-mode-toggle">
      <button
        type="button"
        aria-label="Check in"
        aria-pressed={mode === 'check-in'}
        onClick={() => onMode('check-in')}
      >
        <ScanLine aria-hidden size={22} />
      </button>
      <button
        type="button"
        aria-label="Look up"
        aria-pressed={mode === 'look-up'}
        onClick={() => onMode('look-up')}
      >
        <ScanSearch aria-hidden size={22} />
      </button>
    </fieldset>
  );
}
