import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useReducer } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { baselineForTemplate, paperBindScope } from '@/passkit/print/blocks/bind.ts';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import { facesOf } from '@/passkit/print/frames.ts';
import { layoutScene } from '@/passkit/print/layout.ts';
import { inputFor, REGIONS } from '@/passkit/print/layout-fixtures.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { paperManifestIssues } from '@/passkit/template/paper-static.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { json } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { DesignerProvider } from './context.tsx';
import { PrintMode } from './print-mode.tsx';
import { designerReducer, initialState } from './reducer.ts';

vi.mock('./print-scene.tsx', () => ({ PrintScene: () => null }));

const BASELINE: Block[] = [
  { id: 'plain', kind: 'note', text: 'Doors at 7.' },
  { id: 'order', kind: 'note', text: 'Order {{fields.order}}' },
  { id: 'seat', kind: 'note', text: 'Seat {{fields.seat}}' },
] as Block[];

const detail = {
  id: 'x',
  aliases: [],
  name: 'X',
  signature: false,
  kinds: [],
  blueprints: [],
  only: false,
  needs: [],
  sizes: ['cr80'],
  offers: [],
  options: [],
  mono: null,
  rank: 0,
  defaultFor: [],
  slots: [],
  offered: [],
  baseline: { details: BASELINE },
  regionFaces: { details: 'back' },
  regionRules: { details: { allow: ['note', 'heading', 'field', 'divider'], cap: 8 } },
};

const start = (withSeat: boolean): DesignDoc => {
  const passJson = structuredClone(EVENT_PASS) as unknown as Record<string, unknown>;
  if (withSeat)
    (passJson.eventTicket as { auxiliaryFields: unknown[] }).auxiliaryFields.push({
      key: 'seat',
      label: 'Seat',
      value: '12',
    });
  return {
    passJson,
    manifest: {
      ...structuredClone(EVENT_MANIFEST),
      paper: { schema: 1, size: 'cr80', barcode: 'qr', ink: 'mono', design: 'x' },
    },
    assets: [],
  } as unknown as DesignDoc;
};

let current: DesignDoc;
function Host({ doc0 }: { doc0: DesignDoc }) {
  const [state, dispatch] = useReducer(designerReducer, doc0, (d) => initialState(d));
  current = state.doc;
  return (
    <DesignerProvider
      value={
        {
          state,
          doc: state.doc,
          dispatch,
          edit: () => undefined,
          select: () => undefined,
          focusTarget: () => undefined,
          assetBase: '',
          readOnly: false,
          orgId: 'o1',
          stamps: { count: 0, setCount: () => undefined },
        } as never
      }
    >
      <PrintMode templateId="t1" orgId="o1" issues={null} />
    </DesignerProvider>
  );
}
const mount = (withSeat: boolean) =>
  renderTags(<Host doc0={start(withSeat)} />, {
    '/api/v1/orgs/o1/print-designs/x': () => json(detail),
  });
const listed = () =>
  screen.getAllByTestId(/^block-/).map((e) => e.getAttribute('data-testid')?.slice(6));
const stored = () =>
  (
    (current.manifest.paper as { blocks?: { regions?: { details?: { blocks: Block[] } } } }).blocks
      ?.regions?.details?.blocks ?? []
  ).map((b) => b.id);

const addHeading = async () => {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Add block' }));
  await user.click(screen.getByRole('radio', { name: /Heading/ }));
};

describe('print mode baseline for the document being edited', () => {
  it('leaves out a block the template cannot bind, and stores none after an edit', async () => {
    mount(false);
    await screen.findByTestId('block-plain');
    expect(listed()).toEqual(['plain', 'order']);
    await addHeading();
    await waitFor(() => expect(stored().length).toBeGreaterThan(0));
    expect(stored()).not.toContain('seat');
    expect(stored()).toContain('order');
    expect(screen.queryByText(/no field "seat"/)).toBeNull();
    const codes = paperManifestIssues(current.manifest as never, {
      passJson: current.passJson as never,
    });
    expect(codes.map((i) => i.code)).not.toContain('PAPER_BLOCK_BIND');
  });

  it('lists and stores it when the template has the field', async () => {
    mount(true);
    await screen.findByTestId('block-plain');
    expect(listed()).toEqual(['plain', 'order', 'seat']);
    await addHeading();
    await waitFor(() => expect(stored()).toContain('seat'));
  });

  it('lists the ids the draw path draws', async () => {
    const doc = start(false);
    mount(false);
    await screen.findByTestId('block-plain');
    const ids = listed();
    const scope = paperBindScope(doc.manifest.paper, doc.passJson);
    const withBaseline = (blocks: Block[]) => {
      const d = structuredClone(REGIONS) as PrintDesign;
      for (const { frame } of facesOf(d)) frame.baseline = { details: blocks };
      return d;
    };
    const draw = (blocks: Block[]) =>
      JSON.stringify(layoutScene(inputFor(withBaseline(blocks), 'cr80', { bind: scope })).pages);
    const mine = BASELINE.filter((b) => ids.includes(b.id));
    expect(draw(BASELINE)).toBe(draw(mine));
    expect(baselineForTemplate(BASELINE, scope).map((b) => b.id)).toEqual(ids);
  });
});
