import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import { type CallManagerHandle, callLine } from '../help/use-call-manager.ts';
import { CallManager } from './call-manager.tsx';

const handle = (over: Partial<CallManagerHandle> = {}): CallManagerHandle => ({
  status: 'idle',
  name: undefined,
  raisedAt: null,
  busy: false,
  off: false,
  call: vi.fn(),
  cancel: vi.fn(async () => true),
  note: vi.fn(async () => true),
  ...over,
});
const show = (over: Partial<CallManagerHandle> = {}) => {
  const h = handle(over);
  const view = render(<CallManager {...h} />);
  return { h, ...view };
};
const button = () => screen.getByTestId('scan-call-manager');
const pill = () => screen.queryByTestId('scan-call-pill');

describe('Call manager button', () => {
  it('is named Call manager and one tap sends, with no confirm step', () => {
    const { h } = show();
    expect(button()).toHaveAttribute('title', 'Call manager');
    expect(button()).toHaveAttribute('aria-label', 'Call manager');
    expect(button()).toHaveAttribute('data-status', 'idle');
    fireEvent.click(button());
    expect(h.call).toHaveBeenCalledOnce();
    expect(button()).toHaveClass('pb-gl-on');
    expect(pill()).toBeNull();
  });

  it('carries the state on data-status and names it in the label, with no ring', () => {
    for (const [status, text] of [
      ['waiting', 'Waiting for a manager'],
      ['claimed', 'A manager is coming'],
      ['none', 'No manager online'],
    ] as const) {
      const { unmount } = render(<CallManager {...handle({ status })} />);
      expect(button()).toHaveAttribute('data-status', status);
      expect(button()).toHaveAttribute('aria-label', `Call manager, ${text}`);
      unmount();
    }
  });

  it('keeps the mark coloured while a call is open, mono when it ends', () => {
    const { rerender } = render(<CallManager {...handle({ status: 'waiting' })} />);
    expect(button()).toHaveClass('pb-gl-on');
    rerender(<CallManager {...handle({ status: 'none' })} />);
    expect(button()).not.toHaveClass('pb-gl-on');
    rerender(<CallManager {...handle()} />);
    expect(button()).not.toHaveClass('pb-gl-on');
  });
});

describe('Call manager pill', () => {
  it('reads the status, and has no tab, X or sheet', () => {
    show({ status: 'waiting' });
    expect(pill()).toHaveAttribute('data-expanded', 'true');
    expect(pill()).toHaveTextContent('Waiting for a manager');
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for a manager');
    expect(screen.queryByTestId('scan-call-tab')).toBeNull();
    expect(screen.queryByTestId('scan-call-sheet')).toBeNull();
    expect(document.querySelector('.scan-cm-cancel')).toBeNull();
  });

  it('names who is coming', () => {
    show({ status: 'claimed', name: 'Maya R.' });
    expect(pill()).toHaveTextContent('Maya R. is coming');
  });

  it('says when no manager is online', () => {
    show({ status: 'none' });
    expect(pill()).toHaveTextContent('No manager online');
  });

  it('a tap on the pill folds it, and a new status opens it again', () => {
    const { rerender } = render(<CallManager {...handle({ status: 'waiting' })} />);
    fireEvent.click(pill() as HTMLElement);
    expect(pill()).toHaveAttribute('data-expanded', 'false');
    expect(button()).toHaveClass('pb-gl-on');
    rerender(<CallManager {...handle({ status: 'claimed', name: 'Maya R.' })} />);
    expect(pill()).toHaveAttribute('data-expanded', 'true');
    expect(pill()).toHaveTextContent('Maya R. is coming');
  });

  it('keeps the live text out of the buttons', () => {
    show({ status: 'waiting' });
    const status = screen.getByRole('status');
    expect(status.closest('button')).toBeNull();
  });

  it('closes when the call clears', () => {
    const { rerender } = render(<CallManager {...handle({ status: 'waiting' })} />);
    rerender(<CallManager {...handle()} />);
    expect(pill()).toBeNull();
  });
});

describe('Call manager button while a call is open', () => {
  it('cancels, never sends again, and says so politely', async () => {
    const { h, rerender } = show({ status: 'waiting' });
    fireEvent.click(button());
    expect(h.call).not.toHaveBeenCalled();
    expect(h.cancel).toHaveBeenCalledOnce();
    await waitFor(() => expect(h.cancel).toHaveBeenCalled());
    rerender(<CallManager {...handle()} />);
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Request cancelled'));
  });

  it('dismisses No manager online', () => {
    const { h } = show({ status: 'none' });
    fireEvent.click(button());
    expect(h.cancel).toHaveBeenCalledOnce();
  });

  it('says nothing when the cancel fails', async () => {
    const { h } = show({ status: 'waiting', cancel: vi.fn(async () => false) });
    fireEvent.click(button());
    await waitFor(() => expect(h.cancel).toHaveBeenCalled());
    expect(screen.getByRole('status')).not.toHaveTextContent('Request cancelled');
  });
});

describe('Call manager pill name and focus', () => {
  it('names the pill by its visible text and what a tap does', () => {
    show({ status: 'waiting' });
    expect(screen.getByRole('button', { name: 'Waiting for a manager. Collapse' })).toBe(pill());
  });

  it('names who is coming in the pill', () => {
    show({ status: 'claimed', name: 'Maya R.' });
    expect(pill()).toHaveAccessibleName('Maya R. is coming. Collapse');
  });

  it('announces the status without a ticking time', () => {
    show({ status: 'waiting' });
    expect(screen.getByRole('status').textContent).not.toMatch(/\d:\d\d/);
  });

  it('returns focus to the call button when the pill folds', () => {
    show({ status: 'waiting' });
    (pill() as HTMLElement).focus();
    fireEvent.click(pill() as HTMLElement);
    expect(button()).toHaveFocus();
  });
});

describe('Call manager double-tap guard', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('ignores a tap within a second of the send, then cancels as before', async () => {
    const h = handle();
    const { rerender } = render(<CallManager {...h} />);
    fireEvent.click(button());
    expect(h.call).toHaveBeenCalledOnce();
    const open = handle({ status: 'waiting' });
    rerender(<CallManager {...open} />);
    fireEvent.click(button());
    await vi.advanceTimersByTimeAsync(999);
    fireEvent.click(button());
    expect(open.cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    fireEvent.click(button());
    expect(open.cancel).toHaveBeenCalledOnce();
  });

  it('does not guard a call that was already open', () => {
    const { h } = show({ status: 'waiting' });
    fireEvent.click(button());
    expect(h.cancel).toHaveBeenCalledOnce();
  });
});

describe('callLine', () => {
  it('labels the time by state', () => {
    expect(callLine('waiting', undefined, '1:05')).toBe('Waiting 1:05');
    expect(callLine('claimed', 'Maya R.', '1:05')).toBe('Coming · 1:05');
    expect(callLine('none', undefined, '1:05')).toBe('No manager online');
  });
});
