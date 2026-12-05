import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useReducer } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import { EVENT_MANIFEST, EVENT_PASS } from '@/passkit/template/paper-fixtures.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { json } from '@/web/lib/test-utils.tsx';
import { renderTags } from '../../tags/test-fixtures.tsx';
import { DesignerProvider } from './context.tsx';
import { PrintMode } from './print-mode.tsx';
import { designerReducer, initialState } from './reducer.ts';

const worsts = vi.hoisted(() => [] as boolean[]);
vi.mock('./print-scene.tsx', () => ({ PrintScene: () => null }));
vi.mock('./print-layout.ts', () => ({
  layoutPrint: (_: unknown, worst: boolean) => {
    worsts.push(worst);
    return { fit: worst ? [{ block: 'plain', event: 'ellipsized', slot: 's' }] : [] };
  },
}));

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
  baseline: { details: [{ id: 'plain', kind: 'note', text: 'Doors at 7.' }] as Block[] },
  regionFaces: { details: 'back' },
  regionRules: { details: { allow: ['note', 'heading'], cap: 8 } },
};

const doc0 = {
  passJson: structuredClone(EVENT_PASS),
  manifest: {
    ...structuredClone(EVENT_MANIFEST),
    paper: { schema: 1, size: 'cr80', barcode: 'qr', ink: 'mono', design: 'x' },
  },
  assets: [],
} as unknown as DesignDoc;

function Host() {
  const [state, dispatch] = useReducer(designerReducer, doc0, (d) => initialState(d));
  const value = {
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
  };
  return (
    <DesignerProvider value={value as never}>
      <PrintMode templateId="t1" orgId="o1" issues={null} />
    </DesignerProvider>
  );
}

describe('print mode fit badges', () => {
  it('come from the longest data and stay when the stage shows the sample', async () => {
    renderTags(<Host />, { '/api/v1/orgs/o1/print-designs/x': () => json(detail) });
    const user = userEvent.setup();
    await screen.findByTestId('block-plain');
    const badge = COPY.fitBadge.ellipsized;
    expect((await screen.findAllByText(badge)).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('radio', { name: 'Longest' }));
    await user.click(screen.getByRole('radio', { name: 'Sample' }));
    expect(screen.getAllByText(badge).length).toBeGreaterThan(0);
    expect(worsts.every(Boolean)).toBe(true);
  });
});
