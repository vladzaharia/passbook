import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import type { FieldDef } from '../passes/schema-form/index.ts';
import { MatchEditor } from './match-editor.tsx';
import { type Clause, emptyClause } from './rule-state.ts';

const FIELDS = [
  {
    key: 'tier',
    label: 'Tier',
    widget: 'select',
    options: [
      { value: 'gold', label: 'gold' },
      { value: 'silver', label: 'silver' },
    ],
  },
  { key: 'visits', label: 'Visits', widget: 'number' },
] as unknown as FieldDef[];

function Harness({ start, error }: { start: Clause[]; error?: string }) {
  const [value, setValue] = useState(start);
  return <MatchEditor fields={FIELDS} value={value} onChange={setValue} error={error} />;
}

const tier = { ...emptyClause('tier'), values: ['gold'] };
const visits = { ...emptyClause('visits'), min: '2', max: '5' };

describe('MatchEditor', () => {
  it('shows one condition bare, with Remove', () => {
    render(<Harness start={[tier]} />);
    expect(document.querySelector('[data-repeat-card]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove condition' })).toBeInTheDocument();
  });

  it('turns into cards with chips when collapsed', async () => {
    const user = userEvent.setup();
    render(<Harness start={[tier, visits]} />);
    const cards = document.querySelectorAll<HTMLElement>('[data-repeat-card]');
    expect(cards).toHaveLength(2);
    const second = within(cards[1] as HTMLElement);
    expect(second.getByText('2 to 5')).toBeInTheDocument();
    await user.click(
      within(cards[0] as HTMLElement).getByRole('button', { name: /Tier/, expanded: true }),
    );
    expect(
      within(cards[0] as HTMLElement)
        .getAllByText('gold')
        .some((el) => el.tagName === 'SPAN' && el.className.includes('rounded-full')),
    ).toBe(true);
  });

  it('opens a new condition and focuses it, then goes back to one by removing', async () => {
    const user = userEvent.setup();
    render(<Harness start={[tier, visits]} />);
    await user.click(screen.getByRole('button', { name: 'Remove Visits' }));
    expect(document.querySelector('[data-repeat-card]')).toBeNull();
    await user.click(screen.getByRole('button', { name: /Add condition/ }));
    const cards = document.querySelectorAll('[data-repeat-card]');
    expect(cards).toHaveLength(2);
    const added = cards[1] as HTMLElement;
    expect(within(added).getByRole('button', { name: /Condition 2/, expanded: true })).toBeTruthy();
    expect(added.contains(document.activeElement)).toBe(true);
  });

  it('marks and opens the first unfinished condition when an error shows', () => {
    const { rerender } = render(
      <MatchEditor fields={FIELDS} value={[tier, emptyClause('visits')]} onChange={() => {}} />,
    );
    const cards = () => document.querySelectorAll<HTMLElement>('[data-repeat-card]');
    expect(cards()[0]?.className).not.toMatch(/border-danger/);
    rerender(
      <MatchEditor
        fields={FIELDS}
        value={[tier, emptyClause('visits')]}
        onChange={() => {}}
        error="Finish the condition."
      />,
    );
    expect(cards()[1]?.className).toMatch(/border-danger/);
    expect(cards()[0]?.className).not.toMatch(/border-danger/);
    expect(
      within(cards()[1] as HTMLElement).getByRole('button', { name: /Visits/, expanded: true }),
    ).toBeTruthy();
  });
});
