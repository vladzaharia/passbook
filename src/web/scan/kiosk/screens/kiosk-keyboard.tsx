import { Delete } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { SCAN_TRAY_COPY } from '../../../../shared/copy/scan-tray.ts';
import { QUAD_ALPHABET } from '../../../../shared/quad-code.ts';
import { Keypad } from '../../ui/keypad.tsx';
import '../../staff-sheet/staff-sheet.css';
import './kiosk-keys.css';

/** The QuadCode alphabet: 8 digits and 12 letters, no look-alikes. */
export const CODE_CHARS = [...QUAD_ALPHABET];

export type KeyLayout = 'letters' | 'email' | 'alnum' | 'digits' | 'code';

const {
  space: SPACE,
  keyboard: KEYBOARD,
  numbers: NUMBERS,
  letters: LETTERS,
} = KIOSK_COPY.keyboard;

/** The key sheet, one string per row; a leading `_` is a half-key gap. Values are what they type. */
const ROWS = {
  letters: ['QWERTYUIOP', '_ASDFGHJKL', 'ZXCVBNM'],
  alnum: ['1234567890', 'QWERTYUIOP', '_ASDFGHJKL', 'ZXCVBNM'],
  numbers: ['1234567890', '_@._-+/&#', ",'!?:;*"],
} as const;

const keyId = (k: string) => `kkey-${k === ' ' ? 'space' : k}`;

/**
 * Applies one key to a value. Letters capitalise the start of a name; email stays lower case; digits
 * and code keys append as they are. Nothing leaves this function: no storage, no logging.
 */
export function applyKey(value: string, key: string, layout: KeyLayout, max = 64): string {
  if (key === 'back') return value.slice(0, -1);
  if (value.length >= max) return value;
  if (layout === 'code') return CODE_CHARS.includes(key) ? value + key : value;
  if (layout === 'digits') return /^\d$/.test(key) ? value + key : value;
  if (layout === 'alnum') return /^[A-Za-z0-9-]$/.test(key) ? value + key.toUpperCase() : value;
  if (layout === 'email') return (value + key.toLowerCase()).slice(0, max);
  const prev = value.slice(-1);
  const cap = prev === '' || prev === ' ' || prev === '-' || prev === "'";
  return value + (cap ? key.toUpperCase() : key.toLowerCase());
}

type Press = (key: string) => void;

function Key({
  label,
  aria,
  span = 2,
  kind,
  onPress,
  children,
}: {
  label?: string;
  aria?: string;
  span?: number;
  kind?: 'back' | 'space' | 'layer' | 'action';
  onPress: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      className="ssheet-key kkey"
      data-kind={kind}
      style={{ gridColumn: `span ${span}` }}
      aria-label={aria}
      onClick={onPress}
    >
      {children ?? label}
    </button>
  );
}

/**
 * One on-screen keyboard with three layouts: letters (and email), digits, and the 20-key code grid.
 * Mouse-down is cancelled on the tray so the input keeps focus; the keys are plain buttons.
 */
export function KioskKeyboard({
  layout,
  onKey,
  onBack,
  onAction,
  action,
  actionLabel,
  onLetters,
}: {
  layout: KeyLayout;
  onKey: Press;
  onBack: () => void;
  /** The accent key at the bottom right of the letter keys: Next, or Find on the last field. */
  onAction?: () => void;
  action?: ReactNode;
  actionLabel?: string;
  /** Digits layout only: the ABC key that hands the field back to letters. */
  onLetters?: () => void;
}) {
  const [numbers, setNumbers] = useState(false);
  const keep = (e: React.MouseEvent) => e.preventDefault();
  const back = (
    <Key kind="back" span={3} aria={SCAN_TRAY_COPY.delete} onPress={onBack}>
      <Delete aria-hidden />
    </Key>
  );
  if (layout === 'digits')
    return (
      <fieldset
        className="ssheet-keys kkeys"
        data-layout="digits"
        aria-label={KEYBOARD}
        data-testid="kiosk-keys"
        onMouseDown={keep}
      >
        <Keypad
          onDigit={onKey}
          onDelete={onBack}
          corner={
            onLetters ? (
              <button type="button" className="scan-key" data-kind="mode" onClick={onLetters}>
                {LETTERS}
              </button>
            ) : undefined
          }
        />
      </fieldset>
    );
  if (layout === 'code')
    return (
      <fieldset
        className="ssheet-keys kkeys"
        data-layout="code"
        aria-label={KEYBOARD}
        data-testid="kiosk-keys"
        onMouseDown={keep}
      >
        <div className="kkeys-grid">
          {CODE_CHARS.map((k) => (
            <button key={k} type="button" className="ssheet-key kkey" onClick={() => onKey(k)}>
              {k}
            </button>
          ))}
        </div>
      </fieldset>
    );
  const alnum = layout === 'alnum';
  const rows = alnum ? ROWS.alnum : numbers ? ROWS.numbers : ROWS.letters;
  const mail = layout === 'email';
  const last = rows.length - 1;
  return (
    <fieldset
      className="ssheet-keys kkeys"
      data-layout={layout}
      aria-label={KEYBOARD}
      data-testid="kiosk-keys"
      onMouseDown={keep}
    >
      {rows.map((row, i) => (
        <div className="kkeys-row" key={row}>
          {row.startsWith('_') ? <span style={{ gridColumn: 'span 1' }} /> : null}
          {i === last ? <Key label="-" span={3} onPress={() => onKey('-')} /> : null}
          {[...row.replace('_', '')].map((k) => (
            <Key
              key={keyId(k)}
              label={numbers || mail ? k.toLowerCase() : k}
              onPress={() => onKey(k)}
            />
          ))}
          {i === last ? back : null}
        </div>
      ))}
      <div className="kkeys-row">
        <Key
          kind="layer"
          span={3}
          onPress={() => (alnum ? onLetters?.() : setNumbers(!numbers))}
          label={alnum ? NUMBERS : numbers ? LETTERS : NUMBERS}
        />
        {alnum ? (
          <span style={{ gridColumn: 'span 12' }} />
        ) : mail ? (
          <>
            <Key label="@" onPress={() => onKey('@')} />
            <Key label=".com" span={3} onPress={() => onKey('.com')} />
          </>
        ) : (
          <Key label="'" onPress={() => onKey("'")} />
        )}
        {alnum ? null : (
          <Key kind="space" span={mail ? 8 : 11} aria={SPACE} onPress={() => onKey(' ')} />
        )}
        <Key kind="action" span={alnum ? 5 : 4} aria={actionLabel} onPress={() => onAction?.()}>
          {action ?? KIOSK_COPY.walkIn.next}
        </Key>
      </div>
    </fieldset>
  );
}
