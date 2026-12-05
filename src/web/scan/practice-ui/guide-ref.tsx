import '../../pass-card/barcode-loader.ts';
import { useEffect, useState } from 'react';
import { KIT_COPY } from '../../../shared/copy/scan-practice.ts';
import { PERSONAS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import { Dialog, DialogContent } from '../../ui/dialog.tsx';
import { QrTile } from '../../ui/qr-tile.tsx';
import { COACH_EXTRA_COPY } from './copy.ts';
import type { PracticeKit } from './kit.ts';

const refOf = (id: PersonaId, kit: PracticeKit | null): string => {
  const label = PERSONAS[id].label ?? id.toUpperCase();
  const page = kit?.pages?.[id];
  return page ? `${label} · ${KIT_COPY.practicePack} p. ${page}` : label;
};

/** Which practice pass to scan: its mini code, "P1 · Practice pack p. 5", its name, and Show large. */
export function GuideRef({
  id,
  name,
  kit,
  busy = false,
}: {
  id: PersonaId;
  name: string;
  kit: PracticeKit | null;
  /** A verdict, PIN pad or note is up: the large code gives way to it. */
  busy?: boolean;
}) {
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (busy) setBig(false);
  }, [busy]);
  const code = kit?.codes[id];
  return (
    <div className="scan-coach-guide" data-testid="coach-guide">
      <span className="scan-coach-tile">{code ? <QrTile value={code} label={name} /> : null}</span>
      <span className="scan-coach-who">
        <b>{name}</b>
        <span>{refOf(id, kit)}</span>
      </span>
      {code ? (
        <>
          <button type="button" className="scan-coach-link" onClick={() => setBig(true)}>
            {COACH_EXTRA_COPY.showLarge}
          </button>
          <Dialog open={big} onOpenChange={setBig}>
            <DialogContent title={name}>
              <div className="scan-practice-code" style={{ width: 240, height: 240 }}>
                <QrTile value={code} label={name} />
              </div>
            </DialogContent>
          </Dialog>
        </>
      ) : null}
    </div>
  );
}
