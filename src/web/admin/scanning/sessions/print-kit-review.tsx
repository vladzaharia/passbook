import { Eye, FileText, LayoutGrid, Printer, ScrollText, Users } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KitPiece } from '@/shared/contracts/scan-practice.ts';
import { MODULE_COPY } from '@/shared/copy/scan-practice-modules.ts';
import { PRESET_COPY } from '@/shared/copy/scan-practice-presets.ts';
import { MODULES } from '@/shared/staff-training/modules.ts';
import { errorMessage } from '@/web/lib/errors.ts';
import { Button, Callout, SwitchRow, WizardReview } from '@/web/ui/index.ts';
import { SectionHead } from '@/web/ui/section-head.tsx';
import { type KitDraft, type KitStepId, moduleIsOn, requestOf } from './print-kit-draft.ts';
import { PIECE_LABEL, ROLE_LABEL } from './print-kit-steps.tsx';
import { renderPiece } from './training-api.ts';

const PAPER_LABEL = { letter: 'Letter', legal: 'Legal', ledger: 'Ledger', tabloid: 'Tabloid' };
const THUMB = '#page=1&toolbar=0&navpanes=0&scrollbar=0&view=Fit';

type Thumb = { piece: KitPiece; url: string } | { piece: KitPiece; error: string };

/** Renders each piece as a PDF and shows its first page; the greyscale switch only changes the view. */
function Previews({
  sessionId,
  draft,
  set,
  rehearsalTitle,
}: {
  sessionId: string;
  draft: KitDraft;
  set: (patch: Partial<KitDraft>) => void;
  rehearsalTitle: string;
}) {
  const [thumbs, setThumbs] = useState<Thumb[]>();
  const [busy, setBusy] = useState(false);
  const urls = useRef<string[]>([]);
  const free = useCallback(() => {
    for (const u of urls.current) URL.revokeObjectURL(u);
    urls.current = [];
  }, []);
  useEffect(() => free, [free]);

  async function preview() {
    setBusy(true);
    free();
    const request = requestOf(draft);
    const out = await Promise.all(
      draft.pieces.map(async (piece): Promise<Thumb> => {
        try {
          const url = URL.createObjectURL(await renderPiece(sessionId, piece, request));
          urls.current.push(url);
          return { piece, url };
        } catch (cause) {
          return { piece, error: errorMessage(cause) };
        }
      }),
    );
    setThumbs(out);
    setBusy(false);
  }

  return (
    <SectionHead icon={Eye} title="Preview" id="kit-preview">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" size="sm" loading={busy} onClick={() => void preview()}>
          Preview
        </Button>
        <SwitchRow
          label="Greyscale"
          checked={draft.greyscale}
          onCheckedChange={(greyscale) => set({ greyscale })}
        />
      </div>
      {thumbs ? (
        <ul className="m-0 grid gap-4 p-0 sm:grid-cols-2">
          {thumbs.map((t) => (
            <li key={t.piece} className="m-0 grid list-none gap-1.5">
              <span className="text-sm font-medium text-fg-strong">
                {t.piece === 'practice_pack' ? rehearsalTitle : PIECE_LABEL[t.piece]}
              </span>
              {'url' in t ? (
                <iframe
                  title={`${PIECE_LABEL[t.piece]} preview`}
                  src={`${t.url}${THUMB}`}
                  className={`h-72 w-full rounded-md border border-border bg-white ${draft.greyscale ? 'grayscale' : ''}`}
                />
              ) : (
                <Callout tone="warning">{t.error}</Callout>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </SectionHead>
  );
}

export function PrintKitReview({
  sessionId,
  draft,
  set,
  rehearsalTitle,
  onEdit,
}: {
  sessionId: string;
  draft: KitDraft;
  set: (patch: Partial<KitDraft>) => void;
  rehearsalTitle: string;
  /** Absent for a viewer: the setup is shown as saved, with nothing to change. */
  onEdit?: (id: KitStepId) => void;
}) {
  const on = MODULES.filter((m) => moduleIsOn(draft, m.id)).map((m) => MODULE_COPY[m.id].name);
  const rules = draft.houseRules.split('\n').filter((l) => l.trim()).length;
  const contacts = draft.contacts.split('\n').filter((l) => l.trim()).length;
  return (
    <div className="grid gap-6">
      {onEdit ? (
        <WizardReview<KitStepId>
          onEdit={onEdit}
          consequences={[{ icon: Printer, text: 'The files download as PDFs.' }]}
          sections={[
            {
              id: 'pieces',
              title: 'Pieces',
              rows: draft.pieces.map((p) => ({
                icon: ScrollText,
                title: p === 'practice_pack' ? rehearsalTitle : PIECE_LABEL[p],
              })),
            },
            {
              id: 'use',
              title: 'Roles and use',
              rows: [
                {
                  icon: Users,
                  title: draft.roles.map((r) => ROLE_LABEL[r]).join(', '),
                  line: PRESET_COPY[draft.preset].name,
                },
                { icon: LayoutGrid, title: `${on.length} modules`, line: on.join(', ') || 'None' },
              ],
            },
            {
              id: 'text',
              title: 'Text',
              rows: [
                {
                  icon: FileText,
                  title: `${rules} house rules`,
                  meta: `${contacts} contacts`,
                },
              ],
            },
            {
              id: 'paper',
              title: 'Paper',
              rows: [
                {
                  icon: Printer,
                  title: PAPER_LABEL[draft.paper],
                  line: `${draft.cover} cover · ${draft.size}`,
                },
              ],
            },
          ]}
        />
      ) : null}
      <Previews sessionId={sessionId} draft={draft} set={set} rehearsalTitle={rehearsalTitle} />
    </div>
  );
}
