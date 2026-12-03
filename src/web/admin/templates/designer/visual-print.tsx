/** The print mode outline with the `fixture-regions` design and no sign-in, on any app path (`/` is the marketing page): `/login?visual=print-designer&size=cr80|letter`. Dev and e2e builds only. */
import { useCallback, useMemo, useState } from 'react';
import type { Block, BlockLists } from '@/passkit/print/blocks/schema.ts';
import { REGIONS } from '@/passkit/print/layout-fixtures.ts';
import { keepNoFit } from '@/shared/copy/issues-paper.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { getDesign } from '@/worker/modules/print-designs/catalogue.ts';
import './designer.css';
import { toast } from '../../../ui/index.ts';
import { type FitNote, fitNotes, PrintOutline } from './print-outline.tsx';
import type { FaceName } from './print-outline-model.ts';
import type { Manifest } from './scan/scan-fields.tsx';

type Size = 'cr80' | 'letter';
const own = (id: string, b: Record<string, unknown>) => ({ id, ...b }) as unknown as Block;

const start = (size: Size, removed: boolean): DesignDoc =>
  ({
    passJson: {},
    assets: [],
    manifest: {
      paper: {
        schema: 1,
        size,
        design: 'fixture-regions',
        blocks: {
          regions: {
            details: {
              blocks: [
                { id: 'deh', kind: 'heading', text: 'Details', from: 'deh' },
                own('seat', { kind: 'note', title: 'Seat', text: 'Row 12, seat 4', keep: true }),
                own('menu', {
                  kind: 'columns',
                  pairs: [
                    { label: 'Doors', text: '7 pm' },
                    { label: 'Show', text: '8 pm' },
                  ],
                }),
                own('bring', { kind: 'list', lines: ['Photo ID', 'This pass'], style: 'bullet' }),
                { id: 'den', kind: 'note', text: 'Kept as the design left it.', from: 'den' },
              ],
              ...(removed ? { removed: [] } : {}),
            },
            foot: { blocks: [], removed: removed ? ['foh'] : [] },
          },
        },
      },
    },
  }) as unknown as DesignDoc;

const NOTES: FitNote[] = [
  ...fitNotes([{ block: 'menu', event: 'ellipsized' } as never]),
  { block: 'seat', text: keepNoFit('Seat'), tone: 'danger' },
];

/** The outline over a local document: the same ops and refusals as print mode. */
export function PrintDesignerVisual() {
  const q = new URLSearchParams(location.search);
  const size: Size = q.get('size') === 'letter' ? 'letter' : 'cr80';
  const [doc, setDoc] = useState(() => start(size, true));
  const [face, setFace] = useState<FaceName>(size === 'letter' ? 'front' : 'back');
  // The fixture admits every kind everywhere; Stub is narrowed so the palette shows an allow-list.
  const detail = useMemo(() => {
    const real = getDesign('fixture-regions', size, [REGIONS]);
    return {
      ...real,
      regionRules: {
        ...real.regionRules,
        stub: { allow: ['note', 'field', 'divider'] as never[], cap: 2 },
      },
    };
  }, [size]);
  const baselines = detail.baseline as BlockLists;
  const run = useCallback(
    (op: PaperBlockOp) => {
      try {
        setDoc((d) =>
          applyOpWith(d, op, { baselines, faces: detail.regionFaces, rules: detail.regionRules }),
        );
        return true;
      } catch (e) {
        toast.error(String(e), 'Block not changed');
        return false;
      }
    },
    [baselines, detail],
  );
  return (
    <main className="mx-auto max-w-md p-4" data-testid="print-visual">
      <PrintOutline
        paper={doc.manifest.paper as Record<string, unknown>}
        size={size}
        baselines={baselines as never}
        regionFaces={detail.regionFaces}
        regionRules={detail.regionRules}
        options={[]}
        manifest={doc.manifest as unknown as Manifest}
        notes={NOTES}
        face={face}
        onFace={setFace}
        actions={{ run, remove: (id) => void run({ op: 'paper-block-remove', id }) }}
      />
    </main>
  );
}
