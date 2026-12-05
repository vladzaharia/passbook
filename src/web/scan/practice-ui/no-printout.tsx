import '../../pass-card/barcode-loader.ts';
import { COACH_COPY, PERSONA_COPY } from '../../../shared/copy/scan-practice.ts';
import { PERSONA_IDS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import { QrTile } from '../../ui/qr-tile.tsx';
import { SheetFrame } from '../ui/sheet-frame.tsx';
import type { PracticeKit } from './kit.ts';
import './practice-sheets.css';

/** No printout: the practice codes on this screen, one at a time, to scan from another device. */
export function NoPrintout({ kit, onClose }: { kit: PracticeKit | null; onClose: () => void }) {
  const ids = PERSONA_IDS.filter((id: PersonaId) => kit?.codes[id]);
  return (
    <SheetFrame
      label={COACH_COPY.noPrintout}
      onClose={onClose}
      header={<h2 className="scan-practice-title">{COACH_COPY.noPrintout}</h2>}
    >
      <div className="scan-practice-card" data-testid="no-printout">
        <ul className="scan-practice-codes">
          {ids.map((id) => (
            <li key={id}>
              <span className="scan-practice-code">
                <QrTile value={kit?.codes[id] ?? ''} label={PERSONA_COPY[id]} />
              </span>
              <span>{PERSONA_COPY[id]}</span>
            </li>
          ))}
        </ul>
      </div>
    </SheetFrame>
  );
}
