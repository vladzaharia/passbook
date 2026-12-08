import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { IdentifyStage, ModeFlash } from './look-stage.tsx';
import { ModeToggle } from './mode-toggle.tsx';

describe('Look up on the camera', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('the stage names the mode and takes no tap', () => {
    render(<IdentifyStage />);
    expect(screen.getByText('Look up')).toBeTruthy();
    expect(screen.queryByText('Scans show the record')).toBeNull();
    expect(screen.getByTestId('scan-look-stage').getAttribute('aria-hidden')).toBe('true');
  });
  it('the flash says Look up on, then clears', () => {
    const { rerender } = render(<ModeFlash mode="check_in" dropped={false} />);
    // The live region is mounted from the start so its text change is announced.
    expect(screen.getByRole('status').textContent).toBe('');
    rerender(<ModeFlash mode="identify" dropped={false} />);
    expect(screen.getByRole('status').textContent).toBe('Look up on');
    act(() => {
      vi.advanceTimersByTime(1300);
    });
    expect(screen.getByRole('status').textContent).toBe('');
  });
  it('the flash says Look up turned off when the permission is revoked', () => {
    const { rerender } = render(<ModeFlash mode="identify" dropped={false} />);
    rerender(<ModeFlash mode="check_in" dropped />);
    expect(screen.getByRole('status').textContent).toBe('Look up turned off');
  });
});

describe('the mode toggle', () => {
  it('is hidden unless Look up is allowed', () => {
    const { container } = render(<ModeToggle mode="check-in" onMode={vi.fn()} />);
    expect(container.innerHTML).toBe('');
  });
  it('lights Look up when it is on', () => {
    render(<ModeToggle mode="look-up" onMode={vi.fn()} canIdentify />);
    expect(screen.getByRole('radio', { name: 'Look up' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(
      screen.getByRole('radiogroup', { name: 'Mode' }).parentElement?.hasAttribute('data-look'),
    ).toBe(true);
  });
});
