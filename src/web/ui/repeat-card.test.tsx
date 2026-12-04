import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import { AddRow, RepeatCard, useRepeatCards } from './repeat-card.tsx';

function Harness({ onRemove }: { onRemove?: () => void }) {
  const [cards, setCards] = useState([{ id: 1, open: true }]);
  const added = useRef<number | null>(null);
  return (
    <div>
      {cards.map((c, i) => (
        <RepeatCard
          key={c.id}
          n={i + 1}
          title=""
          placeholder={`Rule ${i + 1}`}
          summary={i === 0 ? ['Mon'] : []}
          emptySummary="Nothing turned on"
          open={c.open}
          autoFocus={added.current === c.id}
          onToggle={() =>
            setCards((all) => all.map((x) => (x.id === c.id ? { ...x, open: !x.open } : x)))
          }
          onRemove={
            cards.length > 1
              ? () => {
                  onRemove?.();
                  setCards((a) => a.filter((x) => x !== c));
                }
              : undefined
          }
        >
          <input aria-label={`Field ${c.id}`} />
        </RepeatCard>
      ))}
      <AddRow
        label="Add rule"
        onAdd={() => {
          const id = cards.length + 1;
          added.current = id;
          setCards([...cards.map((c) => ({ ...c, open: false })), { id, open: true }]);
        }}
      />
    </div>
  );
}

describe('RepeatCard', () => {
  it('toggles its body and shows summary chips or the empty line while collapsed', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const head = screen.getByRole('button', { name: /^Rule 1/ });
    expect(head).toHaveAttribute('aria-expanded', 'true');
    await user.click(head);
    expect(head).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Mon')).toBeInTheDocument();
    expect(screen.getByLabelText('Field 1', { selector: 'input' })).not.toBeVisible();
    await user.click(head);
    expect(screen.queryByText('Mon')).toBeNull();
  });

  it('has no Remove for a single card; Add collapses the others and focuses the new first control', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    expect(screen.getByLabelText('Field 2')).toHaveFocus();
    expect(screen.getByRole('button', { name: /^Rule 1/ })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await user.click(screen.getByRole('button', { name: /^Rule 2/ }));
    expect(screen.getByText('Nothing turned on')).toBeInTheDocument();
  });

  it('removes a card', async () => {
    const onRemove = vi.fn();
    const user = userEvent.setup();
    render(<Harness onRemove={onRemove} />);
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    await user.click(screen.getByRole('button', { name: 'Remove Rule 2' }));
    expect(onRemove).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: /^Rule 2/ })).toBeNull();
  });
});

function Hooked() {
  const [ids, setIds] = useState([1, 2]);
  const rc = useRepeatCards(ids);
  return (
    <div>
      {ids.map((id, i) => (
        <RepeatCard
          key={id}
          n={i + 1}
          title=""
          placeholder={`Rule ${id}`}
          open={rc.isOpen(id)}
          autoFocus={rc.isFresh(id)}
          onToggle={() => rc.toggle(id)}
          onRemove={() => {
            rc.removed(id);
            setIds((a) => a.filter((x) => x !== id));
          }}
        >
          <input aria-label={`Field ${id}`} />
        </RepeatCard>
      ))}
      <AddRow
        label="Add rule"
        onAdd={() => {
          const id = Math.max(...ids) + 1;
          rc.added(id);
          setIds([...ids, id]);
        }}
      />
    </div>
  );
}

const expanded = (n: number) =>
  screen.getByRole('button', { name: new RegExp(`^Rule ${n}`) }).getAttribute('aria-expanded');

describe('useRepeatCards', () => {
  it('opens the first card, collapses the others on add and focuses the new one', async () => {
    const user = userEvent.setup();
    render(<Hooked />);
    expect([expanded(1), expanded(2)]).toEqual(['true', 'false']);
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    expect([expanded(1), expanded(2), expanded(3)]).toEqual(['false', 'false', 'true']);
    expect(screen.getByLabelText('Field 3')).toHaveFocus();
  });

  it('opens a neighbour when the open card is removed and leaves others alone otherwise', async () => {
    const user = userEvent.setup();
    render(<Hooked />);
    await user.click(screen.getByRole('button', { name: 'Remove Rule 2' }));
    expect(expanded(1)).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Add rule' }));
    await user.click(screen.getByRole('button', { name: 'Remove Rule 2' }));
    expect(expanded(1)).toBe('true');
  });
});

function Keyed({ keys, initial }: { keys: string[]; initial?: string }) {
  const rc = useRepeatCards(keys, initial);
  return (
    <div>
      {keys.map((k) => (
        <button type="button" key={k} aria-expanded={rc.isOpen(k)} onClick={() => rc.toggle(k)}>
          {k}
        </button>
      ))}
      <button type="button" onClick={() => rc.removed(keys[0] as string)}>
        drop first
      </button>
    </div>
  );
}

describe('useRepeatCards keys', () => {
  it('opens the first card when keys arrive after mount and when the open key vanishes', () => {
    const { rerender } = render(<Keyed keys={[]} />);
    rerender(<Keyed keys={['x', 'y']} />);
    expect(screen.getByRole('button', { name: 'x' })).toHaveAttribute('aria-expanded', 'true');
    rerender(<Keyed keys={['y']} />);
    expect(screen.getByRole('button', { name: 'y' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('keeps a card collapsed by the user and opens the next one when the open one is removed', async () => {
    const user = userEvent.setup();
    render(<Keyed keys={['x', 'y']} />);
    await user.click(screen.getByRole('button', { name: 'x' }));
    expect(screen.getByRole('button', { name: 'x' })).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByRole('button', { name: 'x' }));
    await user.click(screen.getByRole('button', { name: 'drop first' }));
    expect(screen.getByRole('button', { name: 'y' })).toHaveAttribute('aria-expanded', 'true');
  });
});
