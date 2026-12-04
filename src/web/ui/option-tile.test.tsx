import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Building2 } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import '../lib/test-utils.tsx';
import { OptionTile } from './option-tile.tsx';

const base = { name: 'n', value: 'v', label: 'Label', onSelect: () => {}, checked: false };

describe('OptionTile', () => {
  it('lets a consumer class reach the card, after the defaults', () => {
    render(<OptionTile {...base} className="flex-col p-2" />);
    const face = screen.getByText('Label').closest('span.border') as HTMLElement;
    expect(face).toHaveClass('flex-col', 'p-2');
  });

  it('shows icon, label, description and a radio dot when checked', () => {
    const { container } = render(
      <OptionTile {...base} checked icon={Building2} description="Line" />,
    );
    expect(screen.getByRole('radio', { name: /Label/ })).toBeChecked();
    expect(screen.getByText('Line')).toBeInTheDocument();
    expect(container.querySelector('.wl-choice-pop')).not.toBeNull();
  });

  it('shows no mark when it acts as a button', () => {
    const { container } = render(<OptionTile {...base} mark={false} />);
    expect(container.querySelector('.rounded-full.border')).toBeNull();
  });

  it('selects on click and commits on Enter or double-click', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onCommit = vi.fn();
    render(<OptionTile {...base} onSelect={onSelect} onCommit={onCommit} />);
    await user.click(screen.getByText('Label'));
    expect(onSelect).toHaveBeenCalledWith('v');
    screen.getByRole('radio').focus();
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    await user.dblClick(screen.getByText('Label'));
    expect(onCommit).toHaveBeenCalledTimes(2);
  });

  it('does not select or commit when disabled', async () => {
    const onSelect = vi.fn();
    const onCommit = vi.fn();
    render(<OptionTile {...base} disabled onSelect={onSelect} onCommit={onCommit} />);
    await userEvent.setup().dblClick(screen.getByText('Label'));
    expect(onSelect).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });
});
