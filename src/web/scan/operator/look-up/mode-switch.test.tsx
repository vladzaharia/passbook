import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { installDomShims } from '../../../lib/test-utils.tsx';
import { ModeSlot, ModeSwitch } from './mode-switch.tsx';

installDomShims();

describe('the mode switch', () => {
  it('marks the current mode and switches on a click', () => {
    const onChange = vi.fn();
    render(<ModeSwitch mode="check_in" keys={false} onChange={onChange} />);
    const [checkIn, lookUp] = screen.getAllByRole('radio');
    expect(checkIn?.getAttribute('aria-checked')).toBe('true');
    expect(lookUp?.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(lookUp as HTMLElement);
    expect(onChange).toHaveBeenCalledWith('identify');
  });

  it('shows the C and I keys only for a keyboard', () => {
    const { container, rerender } = render(
      <ModeSwitch mode="identify" keys={false} onChange={() => {}} />,
    );
    expect(container.querySelectorAll('kbd').length).toBe(0);
    rerender(<ModeSwitch mode="identify" keys onChange={() => {}} />);
    expect(container.querySelectorAll('kbd').length).toBe(2);
  });

  it('is absent, not disabled, when the session may not look people up', () => {
    const look = { canLook: false, mode: 'check_in' as const, setMode: () => {} };
    const { container } = render(<ModeSlot look={look} keys />);
    expect(container.innerHTML).toBe('');
  });
});
