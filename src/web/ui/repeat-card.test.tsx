import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import { AddRow, RepeatCard } from './repeat-card.tsx';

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
          <input
            aria-label={`Field ${c.id}`}
            ref={(el) => {
              if (el && added.current === c.id) {
                el.focus();
                added.current = null;
              }
            }}
          />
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
