import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { Block, BlockRegion } from '@/passkit/print/blocks/schema.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { BlockOpError, regionView } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { PrintBlocks } from './print-blocks.tsx';
import type { Manifest } from './scan/scan-fields.tsx';

const BASE: Block[] = [
  { id: 'venue', kind: 'note', text: 'Doors at 7.' },
  { id: 'rule', kind: 'divider' },
];
const region: BlockRegion = 'details';
const start = (paper: Record<string, unknown> = {}): DesignDoc => ({
  passJson: structuredClone(EVENT_PASS) as unknown as DesignDoc['passJson'],
  manifest: {
    ...structuredClone(EVENT_MANIFEST),
    paper: { schema: 1, size: 'cr80', barcode: 'qr', ink: 'mono', design: 'x', ...paper },
  } as unknown as DesignDoc['manifest'],
  assets: [],
});

function Harness({ initial, ops }: { initial: DesignDoc; ops: PaperBlockOp[] }) {
  const [doc, setDoc] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const view = regionView(doc.manifest.paper, region, { details: BASE });
  return (
    <PrintBlocks
      region={region}
      view={view}
      baseline={BASE}
      printTotal={view.blocks.length}
      keepUsed={view.blocks.filter((b) => b.keep).length}
      options={[]}
      manifest={doc.manifest as unknown as Manifest}
      error={error}
      run={(op) => {
        ops.push(op);
        try {
          setDoc(applyOpWith(doc, op, { baselines: { details: BASE } }));
          setError(null);
          return true;
        } catch (e) {
          if (!(e instanceof BlockOpError)) throw e;
          setError(COPY.blockError[e.code]);
          return false;
        }
      }}
      onRemove={(id) => {
        const op: PaperBlockOp = { op: 'paper-block-remove', id };
        ops.push(op);
        setDoc(applyOpWith(doc, op, { baselines: { details: BASE } }));
      }}
    />
  );
}
const mount = (initial = start()) => {
  const ops: PaperBlockOp[] = [];
  render(<Harness initial={initial} ops={ops} />);
  return ops;
};
const rows = () => screen.getAllByTestId(/^block-/);

describe('print blocks panel', () => {
  it('shows the baseline until the first edit', () => {
    mount();
    expect(rows()).toHaveLength(2);
    expect(screen.getByText('2/8')).toBeInTheDocument();
  });

  it('adds a block through the add op', async () => {
    const ops = mount();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add heading' }));
    expect(ops[0]).toMatchObject({ op: 'paper-block-add', region, block: { kind: 'heading' } });
    expect(rows()).toHaveLength(3);
  });

  it('moves a block with the nudge op', async () => {
    const ops = mount();
    await userEvent
      .setup()
      .click(screen.getAllByRole('button', { name: /move .* down/i })[0] as HTMLElement);
    expect(ops[0]).toMatchObject({ op: 'paper-block-nudge', id: 'venue', delta: 1 });
  });

  it('edits the text and toggles keep through the set op', async () => {
    const ops = mount();
    await userEvent.setup().click(within(rows()[0] as HTMLElement).getByRole('switch'));
    expect(ops[0]).toMatchObject({ op: 'paper-block-set', id: 'venue', patch: { keep: true } });
  });

  it('removes a baseline block and restores it', async () => {
    const ops = mount();
    const user = userEvent.setup();
    await user.click(within(rows()[0] as HTMLElement).getByRole('button', { name: /remove/i }));
    expect(ops[0]).toEqual({ op: 'paper-block-remove', id: 'venue' });
    expect(rows()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /^Restore/ }));
    expect(ops[1]).toMatchObject({ op: 'paper-block-add', block: { id: 'venue', from: 'venue' } });
    expect(rows()).toHaveLength(2);
  });

  it('disables add at the region limit', async () => {
    const full = start({
      blocks: {
        regions: {
          details: {
            blocks: Array.from({ length: 8 }, (_, i) => ({ id: `n${i}`, kind: 'divider' })),
          },
        },
      },
    });
    mount(full);
    for (const kind of ['heading', 'note', 'field', 'divider'])
      expect(screen.getByRole('button', { name: `Add ${kind}` })).toBeDisabled();
  });

  it('disables a fourth keep toggle', () => {
    const kept = start({
      blocks: {
        regions: {
          details: {
            blocks: ['a', 'b', 'c', 'd'].map((id, i) => ({
              id,
              kind: 'note',
              text: 't',
              ...(i < 3 ? { keep: true } : {}),
            })),
          },
        },
      },
    });
    mount(kept);
    expect(within(rows()[3] as HTMLElement).getByRole('switch')).toBeDisabled();
  });

  it('upgrades a legacy back on the first edit', async () => {
    const ops = mount(start({ back: [{ title: 'Parking', text: 'Lot B.' }] }));
    expect(rows()).toHaveLength(3);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Add divider' }));
    expect(ops).toHaveLength(1);
    expect(rows()).toHaveLength(4);
    expect(screen.getByDisplayValue('Parking')).toBeInTheDocument();
  });
});
