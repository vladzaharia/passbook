import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { toast } from '../../../ui/toaster.tsx';
import { CallManagerControl } from './call-manager.tsx';
import type { CallManager } from './use-call-manager.ts';

const make = (over: Partial<CallManager> = {}): CallManager => ({
  visible: true,
  state: 'idle',
  name: undefined,
  raisedAt: null,
  busy: false,
  send: vi.fn(),
  cancel: vi.fn(),
  note: vi.fn(async () => true),
  ...over,
});

describe('Call manager control', () => {
  it('draws nothing when help is unavailable', () => {
    const { container } = render(<CallManagerControl m={make({ visible: false })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('sends on one tap, with no confirm step', () => {
    const m = make();
    render(<CallManagerControl m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Call manager' }));
    expect(m.send).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('does not send again while a request is live', () => {
    const m = make({ state: 'waiting' });
    render(<CallManagerControl m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Call manager' }));
    expect(m.send).not.toHaveBeenCalled();
  });

  it.each([
    ['waiting', undefined, 'Waiting for a manager'],
    ['claimed', 'Maya O.', 'Maya O. is coming'],
    ['none', undefined, 'No manager online'],
  ] as const)('shows %s', (state, name, line) => {
    render(<CallManagerControl m={make({ state, name })} />);
    expect(screen.getByRole('status')).toHaveTextContent(line);
    expect(screen.getByRole('button', { name: 'Call manager' })).toHaveAttribute(
      'data-state',
      state,
    );
  });

  it('cancels from the pill', () => {
    const m = make({ state: 'waiting' });
    render(<CallManagerControl m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(m.cancel).toHaveBeenCalledTimes(1);
  });

  it('opens the popover with the elapsed time, a note and cancel', async () => {
    const m = make({ state: 'waiting', raisedAt: Date.now() - 65_000 });
    render(<CallManagerControl m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Waiting for a manager' }));
    expect(await screen.findByText(/Waiting 1:0\d/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Door 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(m.note).toHaveBeenCalledWith('Door 2');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel request' }));
    expect(m.cancel).toHaveBeenCalledTimes(1);
  });

  it('names the elapsed line by state', async () => {
    const m = make({ state: 'claimed', name: 'Maya O.', raisedAt: Date.now() - 65_000 });
    render(<CallManagerControl m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Maya O. is coming' }));
    expect(await screen.findByText(/Coming · 1:0\d/)).toBeInTheDocument();
  });

  it('keeps the note and toasts when it fails', async () => {
    const err = vi.spyOn(toast, 'error').mockImplementation(() => undefined as never);
    const m = make({ state: 'waiting', raisedAt: Date.now(), note: vi.fn(async () => false) });
    render(<CallManagerControl m={m} />);
    fireEvent.click(screen.getByRole('button', { name: 'Waiting for a manager' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Add note' }));
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Door 2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await vi.waitFor(() => expect(err).toHaveBeenCalledWith('Try again.', 'Note not sent'));
    expect(screen.getByLabelText('Note')).toHaveValue('Door 2');
    expect(screen.queryByText('Note sent')).toBeNull();
    err.mockRestore();
  });
});
