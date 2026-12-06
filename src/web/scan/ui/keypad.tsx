import { Delete } from 'lucide-react';
import type { ReactNode } from 'react';
import { QUAD_ALPHABET } from '../../../shared/quad-code.ts';
import { SCAN_TRAY_COPY } from '../../../shared/copy/scan-tray.ts';
import './tray.css';

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

/**
 * The one keypad (codes, PINs): 3 x 4 keys of 60 px, a slot at the bottom left for a mode key, 0
 * and delete. Keys are buttons labelled by their digit; nothing here keeps the digits. While off the keys stay focusable (aria-disabled), so focus
 * is not thrown to the page when a PIN is being checked.
 */
export function Keypad({
  onDigit,
  onDelete,
  disabled,
  corner,
}: {
  onDigit: (digit: string) => void;
  onDelete: () => void;
  disabled?: boolean;
  /** The bottom-left key (ABC); blank when absent. */
  corner?: ReactNode;
}) {
  return (
    <div className="scan-keypad" data-testid="scan-keypad">
      {DIGITS.map((digit) => (
        <button
          key={digit}
          type="button"
          className="scan-key"
          aria-disabled={disabled || undefined}
          onClick={() => !disabled && onDigit(digit)}
        >
          {digit}
        </button>
      ))}
      {corner ?? <span aria-hidden />}
      <button
        type="button"
        className="scan-key"
        aria-disabled={disabled || undefined}
        onClick={() => !disabled && onDigit('0')}
      >
        0
      </button>
      <button
        type="button"
        className="scan-key"
        data-kind="delete"
        aria-label={SCAN_TRAY_COPY.delete}
        aria-disabled={disabled || undefined}
        onClick={() => !disabled && onDelete()}
      >
        <Delete aria-hidden size={28} />
      </button>
    </div>
  );
}

const QUAD_LETTERS = [...QUAD_ALPHABET].filter((c) => /[A-Z]/.test(c));

/** The ABC layer of a QuadCode entry: only the 12 letters of the alphabet (no digits, no look-alikes), and delete. */
export function QuadLetters({
  onLetter,
  onDelete,
  disabled,
}: {
  onLetter: (letter: string) => void;
  onDelete: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="scan-keypad" data-testid="scan-quad-letters" data-cols="4">
      {QUAD_LETTERS.map((letter) => (
        <button
          key={letter}
          type="button"
          className="scan-key"
          aria-disabled={disabled || undefined}
          onClick={() => !disabled && onLetter(letter)}
        >
          {letter}
        </button>
      ))}
      <button
        type="button"
        className="scan-key"
        data-kind="delete"
        aria-label={SCAN_TRAY_COPY.delete}
        aria-disabled={disabled || undefined}
        onClick={() => !disabled && onDelete()}
      >
        <Delete aria-hidden size={28} />
      </button>
    </div>
  );
}
