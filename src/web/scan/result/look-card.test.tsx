import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../lib/test-utils.tsx';
import type { IdentifyResult } from '../machine/identify-state.ts';
import { LookActions } from './look-actions.tsx';
import { IdentityCard } from './look-card.tsx';
import { FailedCard, NotFoundCard, OfflineCard } from './look-states.tsx';

const pass = (id: string, over: Record<string, unknown> = {}) => ({
  passId: id,
  title: `Pass ${id}`,
  status: 'active' as const,
  validity: { from: null, until: null },
  inNow: null,
  actions: [{ id: 'check_in' as const, label: 'Check in', allowed: true }],
  ...over,
});
const result = (passes: ReturnType<typeof pass>[], notes?: boolean): IdentifyResult => ({
  id: 'id1',
  at: Date.UTC(2026, 11, 7, 18),
  outcome: 'identified',
  record: {
    holder: { title: 'Mara Quinn', subtitle: 'Member', photoUrl: null, display: null },
    passes,
    recent: [
      {
        scanId: 's1',
        at: Date.UTC(2026, 11, 6, 18),
        actionLabel: 'Checked in',
        outcome: 'ok',
        scannerName: 'Front',
      },
    ],
    ...(notes
      ? {
          notes: {
            items: [
              { id: 'n1', at: 1, body: 'Waiver signed', by: 'Theo', own: false, edited: false },
            ],
            total: 3,
          },
        }
      : {}),
  },
});

describe('the identity card', () => {
  it('is neutral and names the holder and the pass', () => {
    render(<IdentityCard result={result([pass('a')])} local={[]} onCheckIn={vi.fn()} />);
    expect(screen.getByTestId('scan-look-card').getAttribute('data-kind')).toBe('neutral');
    expect(screen.getByText('Mara Quinn')).toBeTruthy();
    expect(screen.getByText('Not in today')).toBeTruthy();
    expect(screen.queryByTestId('scan-look-pass-checkin')).toBeNull();
  });
  it('gives each of several passes its own Check in', () => {
    const onCheckIn = vi.fn();
    render(
      <IdentityCard result={result([pass('a'), pass('b')])} local={[]} onCheckIn={onCheckIn} />,
    );
    const buttons = screen.getAllByTestId('scan-look-pass-checkin');
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1] as HTMLElement);
    expect(onCheckIn).toHaveBeenCalledWith('b');
  });
  it('hides a Check in the server did not allow', () => {
    const blocked = pass('a', { actions: [{ id: 'check_in', label: 'x', allowed: false }] });
    render(<IdentityCard result={result([blocked, pass('b')])} local={[]} onCheckIn={vi.fn()} />);
    expect(screen.getAllByTestId('scan-look-pass-checkin')).toHaveLength(1);
  });
  it('shows the notes the server sent and how many more', () => {
    render(<IdentityCard result={result([pass('a')], true)} local={[]} onCheckIn={vi.fn()} />);
    expect(screen.getByText('Waiver signed')).toBeTruthy();
    expect(screen.getByText('2 more')).toBeTruthy();
  });
  it('shows no notes without them, but keeps a note waiting to send', () => {
    const local = [{ id: 'l1', body: 'Late', offline: true }];
    render(<IdentityCard result={result([pass('a')])} local={local} onCheckIn={vi.fn()} />);
    expect(screen.getByText('Late')).toBeTruthy();
    expect(screen.getByText('Sends when online')).toBeTruthy();
  });
  it('hides a saved note when the role sees no notes', () => {
    const local = [{ id: 'l1', body: 'Saved one', offline: false }];
    render(<IdentityCard result={result([pass('a')])} local={local} onCheckIn={vi.fn()} />);
    expect(screen.queryByText('Saved one')).toBeNull();
  });
});

describe('the other Look up cards', () => {
  const input = {
    id: 'i',
    at: 1,
    method: 'camera' as const,
    code: 'ABCD-1234',
    sig: 'c:ABCD-1234',
  };
  it('no match shows the code in mono', () => {
    const r: IdentifyResult = { id: 'i', at: 1, outcome: 'not_found' };
    render(<NotFoundCard result={r} input={input} />);
    expect(screen.getByText('No match')).toBeTruthy();
    expect(screen.getByText('ABCD-1234').tagName).toBe('CODE');
  });
  it('offline shows status only and says names need a connection', () => {
    const look = { listed: true, status: 'active' as const, state: null, listAt: 1 };
    render(<OfflineCard look={look} at={1} />);
    expect(screen.getByText('On the roster · valid')).toBeTruthy();
    expect(screen.getByText('Name and notes need a connection')).toBeTruthy();
    expect(screen.getByText('Needs a connection')).toBeTruthy();
  });
  it('a failed look says so', () => {
    render(<FailedCard at={1} />);
    expect(screen.getByText("Couldn't look up")).toBeTruthy();
  });
});

describe('the Look up actions', () => {
  it('offer Check in now, Add note and Done, and hide what is missing', () => {
    const onDone = vi.fn();
    const checkIn = vi.fn();
    const { rerender } = render(<LookActions checkIn={checkIn} onNote={vi.fn()} onDone={onDone} />);
    fireEvent.click(screen.getByText('Check in now'));
    expect(checkIn).toHaveBeenCalled();
    expect(screen.getByText('Add note')).toBeTruthy();
    fireEvent.click(screen.getByText('Done'));
    expect(onDone).toHaveBeenCalled();
    rerender(<LookActions again checkIn={checkIn} onDone={onDone} />);
    expect(screen.getByText('Check in again')).toBeTruthy();
    expect(screen.queryByText('Add note')).toBeNull();
  });
  it('keeps Done neutral while a row Check in is on screen', () => {
    const { rerender } = render(<LookActions rowCheckIn onDone={vi.fn()} />);
    expect(screen.getByTestId('scan-look-done').getAttribute('data-variant')).toBe('gray');
    rerender(<LookActions onDone={vi.fn()} />);
    expect(screen.getByTestId('scan-look-done').getAttribute('data-variant')).toBe('filled');
  });
});

describe('several passes', () => {
  it('"Check in again" is secondary to "Check in now"', () => {
    const inNow = pass('a', { inNow: { since: 1, scanId: 's' } });
    render(<IdentityCard result={result([inNow, pass('b')])} local={[]} onCheckIn={vi.fn()} />);
    const [again, now] = screen.getAllByTestId('scan-look-pass-checkin');
    expect(again?.getAttribute('data-variant')).toBe('gray');
    expect(now?.getAttribute('data-variant')).toBe('filled');
  });
  it('hides the per-pass buttons while the loop is busy', () => {
    render(<IdentityCard result={result([pass('a'), pass('b')])} local={[]} />);
    expect(screen.queryByTestId('scan-look-pass-checkin')).toBeNull();
  });
});

describe('focus', () => {
  it('moves to the card when it opens and back when it closes', async () => {
    const opener = document.createElement('button');
    document.body.append(opener);
    opener.focus();
    const { unmount } = render(
      <IdentityCard result={result([pass('a')])} local={[]} onCheckIn={vi.fn()} />,
    );
    expect(document.activeElement?.id).toBe('scan-look-heading');
    unmount();
    await Promise.resolve();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});
