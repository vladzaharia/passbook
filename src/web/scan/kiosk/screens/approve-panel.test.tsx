import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { BADGE_IN_COPY } from '../../../../shared/copy/staff-sheet.ts';
import { fresh, T0 } from '../fixtures.test-support.ts';
import type { KioskScreen } from '../types.ts';
import { ApprovePanel } from './approve-panel.tsx';

const A = BADGE_IN_COPY.approve;
afterEach(cleanup);
type Approve = Extract<KioskScreen, { s: 'approve' }>;
const GUEST = { name: 'Sam P.', passType: 'Day pass', reason: 'full' as const };

function show(approval: Approve['approval'], over: Partial<Approve> = {}) {
  const dispatch = vi.fn();
  const screen$ = {
    s: 'approve',
    approval,
    busy: false,
    error: null,
    refusals: 0,
    touchedAt: T0,
    ...over,
  } as Approve;
  render(<ApprovePanel state={{ ...fresh(), now: T0 }} screen={screen$} dispatch={dispatch} />);
  return dispatch;
}
const press = (digits: string) => {
  for (const d of digits) fireEvent.click(screen.getByRole('button', { name: d }));
};

describe('the details', () => {
  const approval = { grant: 'g', expiresAt: T0 + 9e4, staff: { name: 'Jamie K.' }, guest: GUEST };

  it('names the manager and the guest with the fixed reason line, and admits once', () => {
    const dispatch = show(approval);
    expect(screen.getByText('Jamie K.')).toBeTruthy();
    expect(screen.getByText('Sam P.')).toBeTruthy();
    expect(screen.getByText('Day pass')).toBeTruthy();
    expect(screen.getByText(A.reason.full)).toBeTruthy();
    fireEvent.click(screen.getByText(A.admit));
    expect(dispatch).toHaveBeenCalledWith({ type: 'approveAdmit' });
  });

  it('shows the earlier time only for already_done and still_inside', () => {
    show({ ...approval, guest: { ...GUEST, reason: 'already_done', at: T0 } });
    expect(screen.getByText(/ · at /)).toBeTruthy();
    cleanup();
    show({ ...approval, guest: { ...GUEST, reason: 'full', at: T0 } });
    expect(screen.queryByText(/ · at /)).toBeNull();
  });

  it('has no back arrow and no initials, and Cancel is off while an admit is in flight', () => {
    show(approval, { busy: true });
    expect(screen.queryByTestId('kiosk-approve-back')).toBeNull();
    expect((screen.getByTestId('kiosk-approve-cancel') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText('JK')).toBeNull();
  });

  it('Cancel dispatches done', () => {
    const dispatch = show(approval);
    fireEvent.click(screen.getByText(A.cancel));
    expect(dispatch).toHaveBeenCalledWith({ type: 'done' });
  });

  it('a stale grant shows one line and disables Admit', () => {
    show(approval, { error: 'BADGE_CHALLENGE_INVALID' });
    expect(screen.getByText(A.stale)).toBeTruthy();
    expect((screen.getByTestId('kiosk-approve-admit') as HTMLButtonElement).disabled).toBe(true);
  });

  it('closes after 20 s idle', () => {
    vi.useFakeTimers();
    const dispatch = show(approval);
    act(() => void vi.advanceTimersByTime(20_100));
    expect(dispatch).toHaveBeenCalledWith({ type: 'done' });
    vi.useRealTimers();
  });

  it('does not close while a call is in flight, and starts the 20 s again when it settles', () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    const at = (busy: boolean) => (
      <ApprovePanel
        state={{ ...fresh(), now: T0 }}
        screen={
          { s: 'approve', approval, busy, error: null, refusals: 0, touchedAt: T0 } as Approve
        }
        dispatch={dispatch}
      />
    );
    const view = render(at(true));
    act(() => void vi.advanceTimersByTime(60_000));
    expect(dispatch).not.toHaveBeenCalled();
    view.rerender(at(false));
    act(() => void vi.advanceTimersByTime(19_000));
    expect(dispatch).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1_500));
    expect(dispatch).toHaveBeenCalledWith({ type: 'done' });
    vi.useRealTimers();
  });
});

describe('a badge that asks for its PIN', () => {
  it('shows the pad first with no staff or guest details, and sends the PIN', () => {
    const dispatch = show({ grant: 'g', expiresAt: T0 + 9e4, needsPin: true });
    expect(screen.getByText(KIOSK_COPY.staff.badgePinTitle)).toBeTruthy();
    expect(screen.queryByText(A.admit)).toBeNull();
    expect(screen.queryByTestId('kiosk-approve-guest')).toBeNull();
    press('246810');
    expect(dispatch).toHaveBeenCalledWith({ type: 'approvePin', pin: '246810' });
  });

  it('a spent challenge shows the stale line', () => {
    show({ grant: 'g', expiresAt: T0 - 1, needsPin: true });
    expect(screen.getByText(A.stale)).toBeTruthy();
  });
});
