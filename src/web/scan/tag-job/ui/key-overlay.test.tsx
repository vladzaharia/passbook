import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import '../../../lib/test-utils.tsx';
import { KeyOverlay } from './key-overlay.tsx';
import { failed, KEY_SCENARIOS, keyStates } from './key-scenarios.ts';

const on = () => ({ tryAgain: vi.fn(), nextTag: vi.fn(), cancel: vi.fn(), dismiss: vi.fn() });

describe('KeyOverlay', () => {
  it('shows the refused words and wires Try again', () => {
    const h = on();
    render(<KeyOverlay state={keyStates['hold-unverified']} on={h} />);
    expect(screen.getByRole('alert').textContent).toContain(
      "Couldn't check this write. Try again.",
    );
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(h.tryAgain).toHaveBeenCalled();
  });

  it('moves focus to the first action on an error and uses role=alert', () => {
    render(<KeyOverlay state={keyStates['hold-expired']} on={on()} />);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Try again' }));
  });

  it('progress is a status and takes no focus', () => {
    render(<KeyOverlay state={keyStates.holding} on={on()} />);
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('Cancel and Try another tag call their handlers', () => {
    const h = on();
    render(<KeyOverlay state={keyStates['hold-unverified']} on={h} />);
    expect(screen.queryByRole('button', { name: 'Try another tag' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(h.cancel).toHaveBeenCalled();
  });

  it('Try another tag shows after a job failure and calls nextTag', () => {
    const h = on();
    render(<KeyOverlay state={failed('TAG_NOT_BLANK')} on={h} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try another tag' }));
    expect(h.nextTag).toHaveBeenCalled();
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
