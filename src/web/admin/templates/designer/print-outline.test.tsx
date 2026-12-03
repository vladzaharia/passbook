import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { applyOpWith } from '@/shared/designer-ops/apply.ts';
import { BlockOpError } from '@/shared/designer-ops/apply-paper-blocks.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { type FitNote, PrintOutline } from './print-outline.tsx';
import type { FaceName, RegionFaceMap, RegionRuleMap } from './print-outline-model.ts';
import type { Manifest } from './scan/scan-fields.tsx';

const BASE = {
  details: [
    { id: 'venue', kind: 'note', text: 'Doors at 7.' },
    { id: 'rule', kind: 'divider' },
  ],
} as unknown as Record<string, Block[]>;
const FACES: RegionFaceMap = { lead: 'front', details: 'back', info: 'back', cutout: 'back' };

const RULES: RegionRuleMap = {
  lead: { allow: ['heading', 'note', 'field', 'divider', 'logo'], cap: 3 },
  details: {
    allow: ['heading', 'note', 'field', 'divider', 'list', 'chips', 'columns', 'logo', 'code'],
    cap: 8,
  },
  info: { allow: ['heading', 'note', 'field', 'divider', 'list'], cap: 8 },
  cutout: { allow: ['heading', 'note', 'field', 'divider', 'columns', 'logo'], cap: 8 },
};

const start = (paper: Record<string, unknown> = {}): DesignDoc => ({
  passJson: structuredClone(EVENT_PASS) as unknown as DesignDoc['passJson'],
  manifest: {
    ...structuredClone(EVENT_MANIFEST),
    paper: { schema: 1, size: 'cr80', barcode: 'qr', ink: 'mono', design: 'x', ...paper },
  } as unknown as DesignDoc['manifest'],
  assets: [],
});

let current: DesignDoc;
const ops: PaperBlockOp[] = [];
const refused: string[] = [];

function Harness({
  initial = start(),
  faces: given = FACES,
  notes = [],
}: {
  initial?: DesignDoc;
  faces?: RegionFaceMap | null;
  notes?: FitNote[];
}) {
  const faces = given ?? undefined;
  const [doc, setDoc] = useState(initial);
  const [face, setFace] = useState<FaceName>('front');
  current = doc;
  const run = (op: PaperBlockOp) => {
    ops.push(op);
    try {
      setDoc(applyOpWith(doc, op, { baselines: BASE, faces, rules: RULES }));
      return true;
    } catch (e) {
      if (!(e instanceof BlockOpError)) throw e;
      refused.push(e.code);
      return false;
    }
  };
  return (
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
      actions={{
        run,
        remove: (id) => {
          run({ op: 'paper-block-remove', id });
        },
      }}
    />
  );
}

const storedIn = (region: string) =>
  (
    (current.manifest.paper as { blocks?: { regions?: Record<string, { blocks: Block[] }> } })
      .blocks?.regions?.[region]?.blocks ?? []
  ).map((b) => b.id);

describe('print outline', () => {
  it('shows a control for two faces and only the regions the face draws', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    expect(screen.getByText('Top')).toBeInTheDocument();
    expect(screen.queryByText('Details')).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Back' }));
    expect(screen.getByText('Details')).toBeInTheDocument();
    expect(screen.getByText('Info')).toBeInTheDocument();
    expect(screen.getByText('Cut-out card')).toBeInTheDocument();
    expect(screen.queryByText('Top')).toBeNull();
    expect(screen.queryByText('Stub')).toBeNull();
  });

  it('has no face control on one face', () => {
    render(<Harness faces={{ details: 'solo', info: 'solo' }} />);
    expect(screen.queryByRole('radiogroup', { name: 'Face' })).toBeNull();
  });

  it('offers a region only what it admits, and caps as disabled items', async () => {
    render(<Harness initial={start()} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Back' }));
    const cut = screen.getByRole('region', { name: 'Cut-out card' });
    await user.click(within(cut).getByRole('button', { name: 'Add block' }));
    const group = within(cut).getByRole('group', { name: 'Add a block' });
    const names = within(group)
      .getAllByRole('button')
      .map((b) => b.textContent);
    expect(names).toEqual(['Heading', 'Note', 'Field', 'Divider', 'Columns', 'Logo']);
    const details = screen.getByRole('region', { name: 'Details' });
    await user.click(within(details).getByRole('button', { name: 'Add block' }));
    expect(within(details).getByRole('button', { name: 'Add list' })).toBeEnabled();
  });

  it('disables the palette once the front lead holds three', async () => {
    const doc = start({
      blocks: {
        regions: {
          lead: {
            blocks: ['a', 'b', 'c'].map((id) => ({ id, kind: 'note', text: id })),
          },
        },
      },
    });
    render(<Harness initial={doc} />);
    const user = userEvent.setup();
    const lead = screen.getByRole('region', { name: 'Top' });
    await user.click(within(lead).getByRole('button', { name: 'Add block' }));
    expect(within(lead).getByRole('button', { name: /Add heading: 3 blocks/ })).toBeDisabled();
  });

  it('adds, selects and edits a block, and duplicates and removes it', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Back' }));
    const details = screen.getByRole('region', { name: 'Details' });
    await user.click(within(details).getByRole('button', { name: 'Add block' }));
    await user.click(within(details).getByRole('button', { name: 'Add divider' }));
    await waitFor(() => expect(storedIn('details')).toHaveLength(3));
    await user.click(within(details).getByRole('button', { name: /^Duplicate Divider 3/ }));
    await waitFor(() => expect(storedIn('details')).toHaveLength(4));
    await user.click(within(details).getByRole('button', { name: /^Remove Divider 4/ }));
    await waitFor(() => expect(storedIn('details')).toHaveLength(3));
  });

  it('reorders with Alt+Arrow and keeps focus on the moved block', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Back' }));
    const pick = screen.getByRole('button', { name: /^Note 1/ });
    pick.focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await waitFor(() => expect(storedIn('details')).toEqual(['rule', 'venue']));
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute('data-target', 'print:venue'),
    );
  });

  it('restores a removed design block', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Back' }));
    await user.click(screen.getByRole('button', { name: /^Remove Divider 2/ }));
    await user.click(await screen.findByRole('button', { name: 'Restore Divider' }));
    await waitFor(() => expect(storedIn('details')).toEqual(['venue', 'rule']));
  });

  it('confirms a reset, listing what is discarded, then resets', async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: 'Back' }));
    const details = screen.getByRole('region', { name: 'Details' });
    await user.click(within(details).getByRole('button', { name: 'Add block' }));
    await user.click(within(details).getByRole('button', { name: 'Add heading' }));
    await waitFor(() => expect(storedIn('details')).toHaveLength(3));
    await user.click(within(details).getByRole('button', { name: /^Reset region/ }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent('Reset Details?');
    expect(dialog).toHaveTextContent(/These blocks are discarded:.*Heading Heading/);
    await user.click(within(dialog).getByRole('button', { name: 'Reset region' }));
    await waitFor(() => expect(storedIn('details')).toEqual([]));
    expect(screen.getByRole('button', { name: /^Note 1/ })).toBeInTheDocument();
  });

  it('disables move until the design has loaded', async () => {
    render(
      <Harness
        faces={null}
        initial={start({
          blocks: { regions: { details: { blocks: [{ id: 'n', kind: 'note', text: 'x' }] } } },
        })}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /^Note 1/ }));
    expect(screen.getByRole('combobox', { name: /Move to/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add block' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: 'Add block' }));
    expect(screen.getByRole('button', { name: /Add heading: Design loading/ })).toBeDisabled();
  });

  it('shows a fit warning on the block it names', async () => {
    render(
      <Harness
        faces={{ details: 'solo' }}
        notes={[{ block: 'venue', text: 'Cut short.', badge: 'Cut short', tone: 'warning' }]}
      />,
    );
    const row = screen.getByTestId('block-venue');
    expect(within(row).getByText('Cut short')).toBeInTheDocument();
    expect(within(row).queryByText('Cut short.')).toBeNull();
    await userEvent.setup().click(within(row).getByRole('button', { name: /^Note 1/ }));
    expect(within(row).getByText('Cut short.')).toBeInTheDocument();
  });
});
