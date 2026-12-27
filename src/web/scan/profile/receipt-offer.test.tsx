import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReceiptOffer } from './receipt-offer.tsx';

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

  it('uses only the account route and closes once on the original deadline', () => {
    const expiresAt = Date.now() + 15_000;
    const close = vi.fn();
    const view = render(<ReceiptOffer expiresAt={expiresAt} onClose={close} />);
    expect(screen.getByTestId('qr').textContent).toBe(`${location.origin}/account`);
    act(() => vi.advanceTimersByTime(14_999));
    view.rerender(<ReceiptOffer expiresAt={expiresAt} onClose={() => close()} />);
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByTestId('qr')).toBeNull();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each(['offline', 'pagehide', 'close'])('clears the code on %s', (event) => {
    const close = vi.fn();
    render(<ReceiptOffer expiresAt={Date.now() + 15_000} onClose={close} />);
    if (event === 'close') fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    else fireEvent(window, new Event(event));
    expect(screen.queryByTestId('qr')).toBeNull();
    act(() => vi.runOnlyPendingTimers());
    expect(close).toHaveBeenCalledTimes(1);
  });
});
