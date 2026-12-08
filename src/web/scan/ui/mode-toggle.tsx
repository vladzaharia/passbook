import { ScanLine, ScanSearch } from 'lucide-react';
import { SegmentedControl } from '../../ui/segmented-control.tsx';
import './look-ui.css';

export type ScanMode = 'check-in' | 'look-up';

const OPTIONS = [
  { value: 'check-in', label: '', title: 'Check in', icon: ScanLine },
  { value: 'look-up', label: '', title: 'Look up', icon: ScanSearch },
] as const;

/**
 * One connected control in the input bar: Check in (the camera reads) or Look up (the roster search).
 * Shown only when the device may look up (`canIdentify`). Look up chosen is lit sky, never a verdict hue.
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
    <div className="scan-mode-toggle" data-look={mode === 'look-up' ? '' : undefined}>
      <SegmentedControl label="Mode" options={OPTIONS} value={mode} onValueChange={onMode} />
    </div>
  );
}
