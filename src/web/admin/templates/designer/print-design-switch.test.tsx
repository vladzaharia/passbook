import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { changeDesignConfirm } from '../../../lib/confirms-print.ts';
import { designSwitchFacts, offerOf, useDesignSwitch } from './print-design-switch.tsx';

const offer = {
  slots: [{ id: 'body', type: 'text' }],
  options: [{ id: 'tone', values: ['light'] }],
};
const base = { id: 'a', kind: 'note', text: 'x' };
const baseline = { lead: [base] } as never;
const paper = {
  blocks: {
    regions: {
      lead: {
        blocks: [
          { id: 'mine', kind: 'note', text: 'own' },
          { id: 'a2', from: 'a', kind: 'note', text: 'x' },
          { id: 'a3', from: 'a', kind: 'note', text: 'edited' },
        ],
        removed: ['b'],
      },
    },
  },
  custom: { slots: { title: { hide: true } }, options: { tone: 'dark' } },
};

describe('design switch facts', () => {
  it('counts own and edited blocks as kept, untouched ones as rebuilt', () => {
    expect(designSwitchFacts(paper, baseline, baseline)).toEqual({
      kept: 2,
      rebuilt: 1,
      removed: 1,
      noPlace: 0,
      slotEdits: 0,
      options: 0,
    });
  });

  it('counts kept blocks of a region the new design lacks as having no place', () => {
    expect(designSwitchFacts(paper, baseline, {} as never)).toMatchObject({
      kept: 0,
      rebuilt: 0,
      noPlace: 3,
    });
  });

  it('is empty for a print the org has not edited', () => {
    expect(designSwitchFacts({}, undefined)).toEqual({
      kept: 0,
      rebuilt: 0,
      removed: 0,
      noPlace: 0,
      slotEdits: 0,
      options: 0,
    });
  });
});

describe('design switch drops', () => {
  const dropped = (custom: object, to = offer) => {
    const facts = designSwitchFacts({ custom }, baseline, baseline, to);
    return {
      counts: [facts.slotEdits, facts.options],
      text: changeDesignConfirm(facts).description,
    };
  };
  it('counts a slot edit the new design lacks, not one it keeps', () => {
    expect(dropped({ slots: { body: { hide: true } } })).toEqual({ counts: [0, 0], text: '' });
    expect(dropped({ slots: { title: { hide: true } } })).toEqual({
      counts: [1, 0],
      text: 'Dropped: 1 content edit.',
    });
  });
  it('counts an option the new design lacks, not one it keeps', () => {
    expect(dropped({ options: { tone: 'light' } })).toEqual({ counts: [0, 0], text: '' });
    expect(dropped({ options: { tone: 'dark' } })).toEqual({
      counts: [0, 1],
      text: 'Dropped: 1 option.',
    });
    expect(dropped({ options: { band: 'thin' } }).counts).toEqual([0, 1]);
  });
});

describe('design switch offer', () => {
  it('counts a slot the design draws only at another size as kept', () => {
    const detail = { slots: [], offered: [{ id: 'title', type: 'text' }], options: [] };
    const facts = designSwitchFacts(
      { custom: { slots: { title: { hide: true } } } },
      baseline,
      baseline,
      offerOf(detail),
    );
    expect(facts.slotEdits).toBe(0);
    expect(
      designSwitchFacts({ custom: { slots: { title: { hide: true } } } }, baseline, baseline, {
        slots: detail.slots,
      }).slotEdits,
    ).toBe(1);
  });
});

describe('design switch confirm', () => {
  it('says what is kept and rebuilt, with the numbers of the rule', () => {
    const c = changeDesignConfirm(designSwitchFacts(paper, baseline, baseline, offer));
    expect(c.title).toBe('Change the design?');
    expect(c.confirmLabel).toBe('Change design');
    expect(c.description).toBe(
      '2 edited blocks kept. 1 rebuilt from the new design. Dropped: 1 content edit and 1 option.',
    );
  });

  it('adds the no-place line only when a block has none', () => {
    const none = changeDesignConfirm({
      kept: 1,
      rebuilt: 2,
      removed: 0,
      noPlace: 0,
      slotEdits: 0,
      options: 0,
    });
    expect(none.description).toBe('1 edited block kept. 2 rebuilt from the new design.');
    const some = changeDesignConfirm({ ...fact, noPlace: 1 });
    expect(some.description).toMatch(/1 has no place in this design and will not print\.$/);
  });
});

const fact = { kept: 3, rebuilt: 2, removed: 0, noPlace: 0, slotEdits: 0, options: 0 };

function Host({ edited, apply }: { edited: boolean; apply: (id: string, ctx: object) => void }) {
  const change = useDesignSwitch({
    paper: edited ? paper : {},
    baseline,
    current: 'one',
    load: async () => ({ baselines: baseline, offer }),
    apply,
  });
  return (
    <>
      <button type="button" onClick={() => change.pick('two')}>
        pick
      </button>
      <button type="button" onClick={() => change.pick('one')}>
        same
      </button>
      {change.dialog}
    </>
  );
}

describe('useDesignSwitch', () => {
  it('applies at once when nothing of the org is at stake', async () => {
    const apply = vi.fn();
    render(<Host edited={false} apply={apply} />);
    await userEvent.setup().click(screen.getByText('pick'));
    await waitFor(() => expect(apply).toHaveBeenCalledWith('two', expect.anything()));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks first when edits exist, and applies on confirm only', async () => {
    const apply = vi.fn();
    const user = userEvent.setup();
    render(<Host edited apply={apply} />);
    await user.click(screen.getByText('pick'));
    expect(apply).not.toHaveBeenCalled();
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change design' }));
    expect(apply).toHaveBeenCalledWith(
      'two',
      expect.objectContaining({ baselines: baseline, switchTo: baseline }),
    );
  });

  it('does nothing when the current design is picked again', async () => {
    const apply = vi.fn();
    render(<Host edited apply={apply} />);
    await userEvent.setup().click(screen.getByText('same'));
    expect(apply).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
