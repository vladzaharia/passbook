import { useReducer, useState } from 'react';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { BlockOpError } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { PrintOutline } from './print-outline.tsx';
import type { FitNote } from './print-outline-fit.ts';
import type { FaceName, RegionFaceMap, RegionRuleMap } from './print-outline-model.ts';
import { designerReducer, initialState } from './reducer.ts';
import type { Manifest } from './scan/scan-fields.tsx';

export const BASE = {
  details: [
    { id: 'venue', kind: 'note', text: 'Doors at 7.' },
    { id: 'rule', kind: 'divider' },
  ],
  lead: [],
  info: [],
  cutout: [],
} as unknown as Record<string, Block[]>;
export const FACES: RegionFaceMap = {
  lead: 'front',
  details: 'back',
  info: 'back',
  cutout: 'back',
};

export const RULES: RegionRuleMap = {
  lead: { allow: ['heading', 'note', 'field', 'divider', 'logo'], cap: 3 },
  details: {
    allow: ['heading', 'note', 'field', 'divider', 'list', 'chips', 'columns', 'logo', 'code'],
    cap: 8,
  },
  info: { allow: ['heading', 'note', 'field', 'divider', 'list'], cap: 8 },
  cutout: { allow: ['heading', 'note', 'field', 'divider', 'columns', 'logo'], cap: 8 },
};

export const start = (paper: Record<string, unknown> = {}): DesignDoc => ({
  passJson: structuredClone(EVENT_PASS) as unknown as DesignDoc['passJson'],
  manifest: {
    ...structuredClone(EVENT_MANIFEST),
    paper: { schema: 1, size: 'cr80', barcode: 'qr', ink: 'mono', design: 'x', ...paper },
  } as unknown as DesignDoc['manifest'],
  assets: [],
});

let current: DesignDoc;
export const ops: PaperBlockOp[] = [];
export const refused: string[] = [];
/** The undo and redo stacks of the harness's designer state. */
export const stacks = { past: 0, future: 0 };

export function Harness({
  initial = start(),
  faces: given = FACES,
  notes = [],
  issues = [],
}: {
  initial?: DesignDoc;
  faces?: RegionFaceMap | null;
  notes?: FitNote[];
  /** Block ids shown as issue buttons that pick the block, as the issues panel does. */
  issues?: string[];
}) {
  const faces = given ?? undefined;
  const [state, dispatch] = useReducer(designerReducer, initial, (d) => initialState(d));
  const doc = state.doc;
  stacks.past = state.past.length;
  stacks.future = state.future.length;
  const [face, setFace] = useState<FaceName>('front');
  const [picked, setPicked] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  current = doc;
  const run = (op: PaperBlockOp) => {
    ops.push(op);
    try {
      applyOpWith(doc, op, { baselines: BASE, faces, rules: RULES });
      dispatch({ type: 'edit', op, at: ops.length * 10_000, baselines: BASE, faces, rules: RULES });
      return true;
    } catch (e) {
      if (!(e instanceof BlockOpError)) throw e;
      refused.push(e.code);
      return false;
    }
  };
  return (
    <>
      {issues.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => {
            setPicked(id);
            setTick((t) => t + 1);
          }}
        >
          {`issue ${id}`}
        </button>
      ))}
      <PrintOutline
        paper={doc.manifest.paper as Record<string, unknown>}
        size="cr80"
        baselines={BASE}
        regionFaces={faces}
        regionRules={RULES}
        options={[]}
        manifest={doc.manifest as unknown as Manifest}
        notes={notes}
        face={face}
        onFace={setFace}
        {...(issues.length ? { selected: picked, onSelect: setPicked, revealTick: tick } : {})}
        actions={{
          run,
          remove: (id) => {
            run({ op: 'paper-block-remove', id });
          },
        }}
      />
    </>
  );
}

export const storedIn = (region: string) =>
  (
    (current.manifest.paper as { blocks?: { regions?: Record<string, { blocks: Block[] }> } })
      .blocks?.regions?.[region]?.blocks ?? []
  ).map((b) => b.id);

/** The blocks stored for a region, whole. */
export const stored = (region: string): Block[] =>
  (current.manifest.paper as { blocks?: { regions?: Record<string, { blocks: Block[] }> } }).blocks
    ?.regions?.[region]?.blocks ?? [];
