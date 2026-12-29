import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReceiptOffer } from './receipt-offer.tsx';

const locator = '0123456789abcdef0123456789abcdef';

vi.mock('../../ui/qr-tile.tsx', () => ({
  QrTile: ({ value }: { value: string }) => <span data-testid="qr">{value}</span>,
}));

describe('the voluntary account link', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses only the exact receipt fragment and closes once on the original deadline', () => {
    const expiresAt = Date.now() + 15_000;
    const close = vi.fn();
    const view = render(<ReceiptOffer locator={locator} expiresAt={expiresAt} onClose={close} />);
    expect(screen.getByTestId('qr').textContent).toBe(
      `${location.origin}/account#receipt=${locator}`,
    );
    act(() => vi.advanceTimersByTime(14_999));
    view.rerender(<ReceiptOffer locator={locator} expiresAt={expiresAt} onClose={() => close()} />);
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each(['offline', 'pagehide', 'visibilitychange', 'close'])('clears on %s', (event) => {
    const close = vi.fn();
    render(<ReceiptOffer locator={locator} expiresAt={Date.now() + 15_000} onClose={close} />);
    if (event === 'close') fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    else if (event === 'visibilitychange') fireEvent(document, new Event(event));
    else fireEvent(window, new Event(event));
    expect(screen.queryByTestId('qr')).toBeNull();
    act(() => vi.runOnlyPendingTimers());
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('never renders an account fallback for an invalid locator', () => {
    render(<ReceiptOffer locator="" expiresAt={Date.now() + 15_000} onClose={vi.fn()} />);
    expect(screen.queryByTestId('qr')).toBeNull();
  });
});
