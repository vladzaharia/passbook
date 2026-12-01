import { ArrowUpRight, Printer } from 'lucide-react';
import { useState } from 'react';
import { PRINT_COPY } from '@/shared/copy/print.ts';
import { useMode } from '../../../lib/mode.ts';
import { Button, CheckboxField } from '../../../ui/index.ts';
import { calibrationUrl, printPdfUrl } from '../print-api.ts';

const GUIDE =
  'https://github.com/vladzaharia/passbook/blob/main/docs/runbooks/card-printer-smart-21.md';
const TURN_KEY = 'passbook.print.turn180';

const readTurn = () => {
  try {
    return localStorage.getItem(TURN_KEY) === '1';
  } catch {
    return false;
  }
};

/** Front and back PDFs for a card print, the 180 degree turn for backs, and the printer guide. */
export function CardFaces({
  passId,
  orgId,
  size,
  disabled,
}: {
  passId: string;
  orgId: string;
  size: string;
  disabled: boolean;
}) {
  const mode = useMode();
  const [turn, setTurn] = useState(readTurn);
  const setTurnSaved = (on: boolean) => {
    setTurn(on);
    try {
      localStorage.setItem(TURN_KEY, on ? '1' : '0');
    } catch {
      // Storage is blocked: the choice lasts for this page only.
    }
  };
  const open = (face: 'front' | 'back') =>
    window.open(
      `${printPdfUrl(passId, face, mode)}${face === 'back' && turn ? '&turn=180' : ''}`,
      '_blank',
      'noopener,noreferrer',
    );
  return (
    <>
      {(['front', 'back'] as const).map((face) => (
        <Button
          key={face}
          variant="outline"
          iconStart={<Printer aria-hidden />}
          disabled={disabled}
          onClick={() => open(face)}
        >
          {face === 'front' ? PRINT_COPY.front : PRINT_COPY.backFace}
        </Button>
      ))}
      <CheckboxField
        label={PRINT_COPY.turn}
        checked={turn}
        onCheckedChange={(v) => setTurnSaved(v === true)}
      />
      <div className="flex w-full flex-wrap gap-x-4 gap-y-1">
        <Button asChild variant="link" size="sm" iconEnd={<ArrowUpRight aria-hidden />}>
          <a href={GUIDE} target="_blank" rel="noreferrer">
            {PRINT_COPY.guide}
          </a>
        </Button>
        <Button asChild variant="link" size="sm" iconEnd={<ArrowUpRight aria-hidden />}>
          <a href={calibrationUrl(orgId, size)} target="_blank" rel="noreferrer">
            {PRINT_COPY.calibration}
          </a>
        </Button>
      </div>
    </>
  );
}
