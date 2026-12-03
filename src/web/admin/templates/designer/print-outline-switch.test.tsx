import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useReducer, useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import { PrintOutline } from './print-outline.tsx';
import { BASE, FACES, RULES, start } from './print-outline-harness.tsx';
import { designerReducer, initialState } from './reducer.ts';
import type { Manifest } from './scan/scan-fields.tsx';

const NEXT = {
  details: [
    { id: 'venue', kind: 'note', text: 'Gates at 8.' },
    { id: 'park', kind: 'note', text: 'Park behind.' },
  ],
  lead: [],
  info: [],
  cutout: [],
} as unknown as Record<string, Block[]>;

/** The designer's reducer plus the outline, as the print mode wires them: baselines follow the design. */
function Switching() {
  const [state, dispatch] = useReducer(designerReducer, undefined, () =>
    initialState(start({ design: 'a' })),
  );
  const [baselines, setBaselines] = useState(BASE);
  const run = (op: Parameters<typeof dispatch>[0] & { type: 'edit' }) => dispatch(op);
  return (
    <>
      <button
        type="button"
        onClick={() =>
          run({
            type: 'edit',
            op: {
              op: 'paper-block-add',
              region: 'details',
              block: { id: 'mine', kind: 'note', text: 'Bring ID.' },
            },
            baselines: BASE,
            faces: FACES,
            rules: RULES,
          })
        }
      >
        add
      </button>
      <button
        type="button"
        onClick={() => {
          run({
            type: 'edit',
            op: { op: 'paper', patch: { design: 'b' } },
            baselines: BASE,
            switchTo: NEXT,
          });
          setBaselines(NEXT);
        }}
      >
        switch
      </button>
      <PrintOutline
        paper={state.doc.manifest.paper as Record<string, unknown>}
        size="cr80"
        baselines={baselines}
        regionFaces={FACES}
        regionRules={RULES}
        options={[]}
        manifest={state.doc.manifest as unknown as Manifest}
        notes={[]}
        face="back"
        onFace={() => {}}
        actions={{ run: () => true, remove: () => {} }}
      />
    </>
  );
}

describe('print outline after a design switch', () => {
  it('shows the new design rows and no stale copies of the old ones', async () => {
    const user = userEvent.setup();
    render(<Switching />);
    await user.click(screen.getByText('add'));
    expect(await screen.findByText('Doors at 7.')).toBeInTheDocument();
    await user.click(screen.getByText('switch'));
    expect(await screen.findByText('Gates at 8.')).toBeInTheDocument();
    expect(screen.getByText('Park behind.')).toBeInTheDocument();
    expect(screen.getByText('Bring ID.')).toBeInTheDocument();
    expect(screen.queryByText('Doors at 7.')).toBeNull();
  });
});
