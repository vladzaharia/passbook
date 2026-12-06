import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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
const show = (over: Partial<CallManagerHandle> = {}, defaultSheet = false) => {
  const h = handle(over);
  render(<CallManager {...h} defaultSheet={defaultSheet} />);
  return h;
};

describe('Call manager button', () => {
  it('is named Call manager and one tap sends, with no confirm step', () => {
    const h = show();
    const button = screen.getByRole('button', { name: 'Call manager' });
    expect(button).toHaveAttribute('title', 'Call manager');
    expect(button).toHaveAttribute('data-status', 'idle');
    fireEvent.click(button);
    expect(h.call).toHaveBeenCalledOnce();
    expect(button).toHaveAttribute('data-fill');
    expect(screen.queryByTestId('scan-call-tab')).toBeNull();
  });

  it('carries the ring state on the button', () => {
    for (const status of ['waiting', 'claimed', 'none'] as const) {
      const { unmount } = render(<CallManager {...handle({ status })} />);
      expect(screen.getByTestId('scan-call-manager')).toHaveAttribute('data-status', status);
      unmount();
    }
  });
});

describe('Call manager tab', () => {
  it('reads Waiting for a manager, and Cancel cancels', () => {
    const h = show({ status: 'waiting', raisedAt: Date.now() });
    expect(screen.getByRole('status')).toHaveTextContent('Waiting for a manager');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(h.cancel).toHaveBeenCalledOnce();
  });

  it('names who is coming, or says a manager is', () => {
    show({ status: 'claimed', name: 'Maya R.', raisedAt: Date.now() });
    expect(screen.getByRole('status')).toHaveTextContent('Maya R. is coming');
  });

  it('says when no manager is online', () => {
    show({ status: 'none', raisedAt: Date.now() });
    expect(screen.getByRole('status')).toHaveTextContent('No manager online');
  });

  it('a tap on the button while live opens the sheet instead of sending again', () => {
    const h = show({ status: 'waiting', raisedAt: Date.now() });
    fireEvent.click(screen.getByTestId('scan-call-manager'));
    expect(h.call).not.toHaveBeenCalled();
    expect(screen.getByTestId('scan-call-sheet')).toBeInTheDocument();
  });
});

describe('Call manager sheet', () => {
  it('adds a note and closes', async () => {
    const h = show({ status: 'waiting', raisedAt: Date.now() - 65_000 }, true);
    expect(screen.getByText('Waiting 1:05')).toBeInTheDocument();
    const add = screen.getByRole('button', { name: 'Add note' });
    expect(add).toBeDisabled();
    fireEvent.change(screen.getByRole('textbox', { name: 'Add note' }), {
      target: { value: ' at gate 3 ' },
    });
    fireEvent.click(add);
    expect(h.note).toHaveBeenCalledWith('at gate 3');
    await waitFor(() => expect(screen.queryByTestId('scan-call-sheet')).toBeNull());
  });

  it('keeps the sheet and the text when the note fails', async () => {
    const h = show(
      { status: 'waiting', raisedAt: Date.now(), note: vi.fn(async () => false) },
      true,
    );
    const field = screen.getByRole('textbox', { name: 'Add note' });
    fireEvent.change(field, { target: { value: 'at gate 3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(h.note).toHaveBeenCalled());
    expect(screen.getByTestId('scan-call-sheet')).toBeInTheDocument();
    expect(field).toHaveValue('at gate 3');
  });

  it('labels the time by state', () => {
    expect(callLine('waiting', undefined, '1:05')).toBe('Waiting 1:05');
    expect(callLine('claimed', 'Maya R.', '1:05')).toBe('Coming · 1:05');
    expect(callLine('none', undefined, '1:05')).toBe('No manager online');
  });

  it('keeps the live text out of the buttons', () => {
    show({ status: 'waiting', raisedAt: Date.now() });
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Waiting for a manager');
    expect(status.closest('button')).toBeNull();
  });

  it('cancels the request', () => {
    const h = show({ status: 'claimed', name: 'Maya R.', raisedAt: Date.now() }, true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    expect(h.cancel).toHaveBeenCalledOnce();
  });

  it('keeps the sheet when the cancel fails', async () => {
    const h = show(
      {
        status: 'waiting',
        raisedAt: Date.now(),
        cancel: vi.fn(async () => false),
      },
      true,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(h.cancel).toHaveBeenCalled());
    expect(screen.getByTestId('scan-call-sheet')).toBeInTheDocument();
  });

  it('closes the sheet when the cancel works', async () => {
    show({ status: 'waiting', raisedAt: Date.now() }, true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    await waitFor(() => expect(screen.queryByTestId('scan-call-sheet')).toBeNull());
  });

  it('the status line is its own button, named apart from the round one', () => {
    const h = show({ status: 'waiting', raisedAt: Date.now() });
    expect(screen.getAllByRole('button', { name: 'Call manager' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Call manager status, open' }));
    expect(h.call).not.toHaveBeenCalled();
    expect(screen.getByTestId('scan-call-sheet')).toBeInTheDocument();
  });

  it('closes when the call clears', () => {
    const { rerender } = render(
      <CallManager {...handle({ status: 'waiting', raisedAt: 1 })} defaultSheet />,
    );
    rerender(<CallManager {...handle()} defaultSheet />);
    expect(screen.queryByTestId('scan-call-sheet')).toBeNull();
    expect(screen.queryByTestId('scan-call-tab')).toBeNull();
  });
});
