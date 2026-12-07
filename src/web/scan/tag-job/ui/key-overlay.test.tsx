import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import '../../../lib/test-utils.tsx';
import { KEY_SCENARIOS, keyStates } from '../../visual-key.tsx';
import { KeyOverlay } from './key-overlay.tsx';

const on = () => ({ tryAgain: vi.fn(), nextTag: vi.fn(), cancel: vi.fn(), dismiss: vi.fn() });

describe('KeyOverlay', () => {
  it('shows the refused words and wires Try again', () => {
    const h = on();
    render(<KeyOverlay state={keyStates['hold-unverified']} on={h} />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      "Couldn't check this write. Try again.",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(h.tryAgain).toHaveBeenCalled();
  });

  it('Done closes a finished job', () => {
    const h = on();
    render(<KeyOverlay state={keyStates.done} on={h} />);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(h.dismiss).toHaveBeenCalled();
  });

  it.each(KEY_SCENARIOS)('%s has no axe violations', async (scenario) => {
    const { container } = render(<KeyOverlay state={keyStates[scenario]} on={on()} />);
    expect((await axe(container)).violations).toEqual([]);
  });
});
