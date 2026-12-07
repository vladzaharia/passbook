import { LOOK_COPY } from '../../../../shared/copy/scan-operator-look.ts';
import type { ScanMode } from '../../machine/identify-state.ts';
import { Kbd } from '../workspace/command-field.tsx';
import './look-feed.css';

const M = LOOK_COPY.mode;

/** Check in or Look up, two segments. Absent unless the session may look people up. */
export function ModeSwitch({
  mode,
  keys,
  onChange,
}: {
  mode: ScanMode;
  keys: boolean;
  onChange: (mode: ScanMode) => void;
}) {
  const segment = (value: ScanMode, label: string, key: string) => (
    // biome-ignore lint/a11y/useSemanticElements: a two-segment switch, not a form radio
    <button
      type="button"
      role="radio"
      aria-checked={mode === value}
      aria-keyshortcuts={key}
      data-on={mode === value ? '' : undefined}
      onClick={() => onChange(value)}
    >
      {label}
      {keys ? <Kbd>{key}</Kbd> : null}
    </button>
  );
  return (
    <div className="lk-switch" role="radiogroup" aria-label={M.label} data-testid="mode-switch">
      {segment('check_in', M.checkIn, 'C')}
      {segment('identify', M.lookUp, 'I')}
    </div>
  );
}

/** The switch for an Operator: nothing at all when the session may not look people up. */
export function ModeSlot({
  look,
  keys,
}: {
  look: { canLook: boolean; mode: ScanMode; setMode: (mode: ScanMode) => void };
  keys: boolean;
}) {
  return look.canLook ? <ModeSwitch mode={look.mode} keys={keys} onChange={look.setMode} /> : null;
}
