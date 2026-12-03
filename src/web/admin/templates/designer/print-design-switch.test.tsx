import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { changeDesignConfirm } from '../../../lib/confirms-print.ts';
import { designSwitchFacts, useDesignSwitch } from './print-design-switch.tsx';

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
    expect(designSwitchFacts(paper, baseline)).toEqual({
      kept: 2,
      rebuilt: 1,
      removed: 1,
      slotEdits: 1,
      options: 1,
    });
  });

  it('is empty for a print the org has not edited', () => {
    expect(designSwitchFacts({}, undefined)).toEqual({
      kept: 0,
      rebuilt: 0,
      removed: 0,
      slotEdits: 0,
      options: 0,
    });
  });
});

describe('design switch confirm', () => {
  it('says what is kept, rebuilt and dropped', () => {
    const c = changeDesignConfirm(designSwitchFacts(paper, baseline));
    expect(c.title).toBe('Change the design?');
    expect(c.confirmLabel).toBe('Change design');
    expect(c.description).toMatch(/Kept: 2 blocks/);
    expect(c.description).toMatch(/removed stay removed/);
    expect(c.description).toMatch(/not drawn/);
  });

  it('leaves out what does not apply', () => {
    const c = changeDesignConfirm({ kept: 0, rebuilt: 2, removed: 0, slotEdits: 0, options: 0 });
    expect(c.description).not.toMatch(/Kept/);
    expect(c.description).not.toMatch(/not drawn/);
  });
});

function Host({ edited, apply }: { edited: boolean; apply: (id: string) => void }) {
  const change = useDesignSwitch({
    paper: edited ? paper : {},
    baseline,
    current: 'one',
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
    expect(apply).toHaveBeenCalledWith('two');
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
    expect(apply).toHaveBeenCalledWith('two');
  });

  it('does nothing when the current design is picked again', async () => {
    const apply = vi.fn();
    render(<Host edited apply={apply} />);
    await userEvent.setup().click(screen.getByText('same'));
    expect(apply).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
