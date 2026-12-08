import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_COPY } from '../../../../shared/copy/scan-kiosk.ts';
import { BADGE_IN_COPY, STAFF_SHEET_COPY } from '../../../../shared/copy/staff-sheet.ts';
import { LAST_REFUSAL_FRESH_MS } from '../../../../shared/kiosk-refusal.ts';
import { ScanApiError } from '../../api/scan-api.ts';
import { sound } from '../../sound/player.ts';
import { fresh, T0 } from '../fixtures.test-support.ts';
import { KIOSK_TIMING as T } from '../timing.ts';
import type { KioskState } from '../types.ts';
import { StaffHotspot } from './staff-hotspot.tsx';
import { StaffPanel } from './staff-panel.tsx';

const S = KIOSK_COPY.staff;
afterEach(cleanup);

const base = (over: Partial<Extract<KioskState['screen'], { s: 'staff' }>> = {}) =>
  ({
    s: 'staff',
    phase: 'menu',
    busy: false,
    refusals: 0,
    error: null,
    who: { name: 'Dana', role: 'Desk' },
    challenge: null,
    touchedAt: 0,
    ...over,
  }) as Extract<KioskState['screen'], { s: 'staff' }>;

function show(over: Partial<KioskState> = {}, screenOver = {}, unsent = 0) {
  const staff = {
    lookup: vi.fn(),
    admit: vi.fn(async () => undefined),
    pause: vi.fn(async () => undefined),
    resume: vi.fn(async () => undefined),
    unsent: vi.fn(async () => unsent),
    exit: vi.fn(async () => undefined),
  };
  const dispatch = vi.fn();
  const state = { ...fresh(), ...over };
  const sc = base(screenOver);
  render(<StaffPanel state={state} screen={sc} staff={staff} dispatch={dispatch} />);
  return { staff, dispatch };
}
const press = (digits: string) => {
  for (const d of digits) fireEvent.click(screen.getByRole('button', { name: d }));
};

describe('staff menu', () => {
  it('shows who is in and the actions, without Admit anyway when nothing was refused', () => {
    show();
    expect(screen.getByText('Dana · Desk')).toBeTruthy();
    expect(screen.queryByTestId('kiosk-staff-admit')).toBeNull();
    expect(screen.getByText(STAFF_SHEET_COPY.pause)).toBeTruthy();
    expect(screen.getByText(S.exit)).toBeTruthy();
  });

  it('offers Admit anyway only for a fresh refusal, and sends it', async () => {
    const now = fresh().now;
    const { staff } = show({ lastRefusal: now - 30_000 });
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-admit')));
    expect(staff.admit).toHaveBeenCalledWith({ lastRefusal: true });
  });

  it('uses the server window: offered just inside it, gone at its end', () => {
    const now = fresh().now;
    show({ lastRefusal: now - LAST_REFUSAL_FRESH_MS + 1 });
    expect(screen.queryByTestId('kiosk-staff-admit')).not.toBeNull();
    cleanup();
    show({ lastRefusal: now - LAST_REFUSAL_FRESH_MS });
    expect(screen.queryByTestId('kiosk-staff-admit')).toBeNull();
  });

  it('drops Admit anyway once the refusal is two minutes old, and while paused', () => {
    const now = fresh().now;
    show({ lastRefusal: now - 121_000 });
    expect(screen.queryByTestId('kiosk-staff-admit')).toBeNull();
    cleanup();
    show({ lastRefusal: now - 1000, halt: 'paused' });
    expect(screen.queryByTestId('kiosk-staff-admit')).toBeNull();
  });

  it('pauses, and offers Resume while paused', async () => {
    const a = show();
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-pause')));
    expect(a.staff.pause).toHaveBeenCalled();
    cleanup();
    const b = show({ halt: 'paused' });
    expect(screen.getByText(STAFF_SHEET_COPY.resume)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-pause')));
    expect(b.staff.resume).toHaveBeenCalled();
  });

  it('says why a call was refused, in one sentence', async () => {
    const { staff } = show({ lastRefusal: fresh().now });
    staff.admit.mockRejectedValueOnce(
      new ScanApiError({ status: 409, code: 'KIOSK_NO_REFUSAL', detail: 'x' }),
    );
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-admit')));
    expect(screen.getByRole('alert').textContent).toBe(S.noRefusal);
  });

  it('shows the role-too-low sentence for a 403', async () => {
    const { staff } = show();
    staff.pause.mockRejectedValueOnce(
      new ScanApiError({ status: 403, code: 'KIOSK_NOT_ALLOWED', detail: 'x' }),
    );
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-pause')));
    expect(screen.getByRole('alert').textContent).toBe(S.tooLow);
  });

  it('puts Pause first, Unpair last, with fixed labels', () => {
    show();
    const rows = screen.getAllByRole('button').filter((b) => b.className === 'ssheet-row');
    expect(rows[0]?.getAttribute('data-testid')).toBe('kiosk-staff-pause');
    expect(rows.at(-1)?.getAttribute('data-testid')).toBe('kiosk-staff-exit');
    expect(STAFF_SHEET_COPY.pause).toBe('Pause');
    expect(STAFF_SHEET_COPY.resume).toBe('Resume');
  });

  it('shows the Brightness setting in the device line, not as a control', () => {
    show();
    expect(screen.queryByTestId('kiosk-staff-brightness')).toBeNull();
    expect(document.body.textContent).toContain('Brightness Auto');
    cleanup();
    const config = { ...fresh().config, brightness: { mode: 'fixed', fixed: 55 } };
    show({ config: config as unknown as KioskState['config'] });
    expect(document.body.textContent).toContain('Brightness 55%');
  });

  it('hides the Sound row unless the station setting is on', () => {
    show();
    expect(screen.queryByTestId('kiosk-staff-sound')).toBeNull();
  });

  it('toggles the device Sound flag when the station setting is on', () => {
    sound.setEnabled(false);
    show({ config: { ...fresh().config, sound: true } as unknown as KioskState['config'] });
    expect(screen.getByTestId('kiosk-staff-sound').textContent).toContain(S.off);
    fireEvent.click(screen.getByTestId('kiosk-staff-sound'));
    expect(sound.enabled()).toBe(true);
    expect(screen.getByTestId('kiosk-staff-sound').textContent).toContain(S.on);
    sound.setEnabled(false);
  });

  it('Reload reloads the page', () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    show();
    fireEvent.click(screen.getByTestId('kiosk-staff-reload'));
    expect(reload).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('shows the device line: name, connection, version', () => {
    show({ net: { online: false, since: 0 } });
    const line = screen.getByTestId('kiosk-staff-device').textContent ?? '';
    expect(line).toContain(S.offline);
    expect(line).toContain(S.web);
  });

  it('Done leaves the menu', () => {
    const { dispatch } = show();
    fireEvent.click(screen.getByTestId('kiosk-staff-done'));
    expect(dispatch).toHaveBeenCalledWith({ type: 'done' });
  });
});

describe('unpair confirm', () => {
  it('asks for the PIN again, and unpairs with it', async () => {
    const { staff } = show();
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-exit')));
    expect(screen.getByText(S.unpairTitle)).toBeTruthy();
    expect(staff.exit).not.toHaveBeenCalled();
    await act(async () => press('246135'));
    expect(staff.exit).toHaveBeenCalledWith('246135');
  });

  it('Cancel goes back to the menu without a call', async () => {
    const { staff } = show();
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-exit')));
    fireEvent.click(screen.getByTestId('kiosk-staff-cancel'));
    expect(screen.getByTestId('kiosk-staff-menu')).toBeTruthy();
    expect(staff.exit).not.toHaveBeenCalled();
  });

  it('shows a wrong PIN and stays on the pad', async () => {
    const { staff } = show();
    staff.exit.mockRejectedValueOnce(
      new ScanApiError({ status: 400, code: 'PIN_INVALID', detail: 'x' }),
    );
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-exit')));
    await act(async () => press('111111'));
    expect(screen.getByRole('alert').textContent).toBe(S.pinWrong);
    expect(screen.getByText(S.unpairTitle)).toBeTruthy();
  });
});

describe('staff PIN pad', () => {
  it('sends the PIN to the core after six digits', () => {
    const { dispatch } = show({}, { phase: 'pin', who: null });
    expect(screen.getByText(BADGE_IN_COPY.orPin)).toBeTruthy();
    press('123456');
    expect(dispatch).toHaveBeenCalledWith({ type: 'staffPin', pin: '123456' });
  });

  it.each([
    ['KIOSK_PIN_LOCKED', S.pinLocked],
    ['KIOSK_STAFF_SIGN_IN_OFF', S.signInOff],
    ['KIOSK_PIN_RESET', S.pinReset],
    ['KIOSK_NETWORK', S.network],
  ])('says %s in one sentence', (code, line) => {
    show({}, { phase: 'pin', who: null, error: code, refusals: 1 });
    expect(screen.getByRole('alert').textContent).toBe(line);
  });

  it('stops taking digits while locked', () => {
    const { dispatch } = show({}, { phase: 'pin', who: null, error: 'KIOSK_PIN_LOCKED' });
    press('123456');
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('staff entry', () => {
  it('opens after a two-second hold, not before', () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    render(<StaffHotspot dispatch={dispatch} />);
    const spot = screen.getByTestId('kiosk-staff-hotspot');
    fireEvent.pointerDown(spot);
    act(() => void vi.advanceTimersByTime(T.STAFF_HOLD - 1));
    expect(dispatch).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2));
    expect(dispatch).toHaveBeenCalledWith({ type: 'open', to: 'staff' });
    vi.useRealTimers();
  });

  it('does nothing when the finger lifts early', () => {
    vi.useFakeTimers();
    const dispatch = vi.fn();
    render(<StaffHotspot dispatch={dispatch} />);
    const spot = screen.getByTestId('kiosk-staff-hotspot');
    fireEvent.pointerDown(spot);
    act(() => void vi.advanceTimersByTime(1500));
    fireEvent.pointerUp(spot);
    act(() => void vi.advanceTimersByTime(5000));
    expect(dispatch).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
});

describe('badge sign-in on the pad', () => {
  it('offers the badge until a read asks for the PIN, then titles the pad for the PIN', () => {
    show({}, { phase: 'pin', who: null });
    expect(screen.getByText(BADGE_IN_COPY.tapOrShow)).toBeTruthy();
    cleanup();
    show({}, { phase: 'pin', who: null, challenge: { id: 'ch1', expiresAt: T0 + 60_000 } });
    expect(screen.queryByText(BADGE_IN_COPY.tapOrShow)).toBeNull();
    expect(screen.getAllByText(S.badgePinTitle).length).toBeGreaterThan(0);
  });
});

describe('exit with unsent check-ins', () => {
  it('asks first with the count; Cancel keeps the session', async () => {
    const { staff } = show({}, {}, 3);
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-exit')));
    expect(screen.getByText('3 check-ins not sent. Exiting deletes them.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('kiosk-staff-unsent-keep'));
    expect(screen.getByTestId('kiosk-staff-menu')).toBeTruthy();
    expect(staff.exit).not.toHaveBeenCalled();
  });

  it('Exit anyway goes on to the PIN', async () => {
    const { staff } = show({}, {}, 1);
    await act(async () => fireEvent.click(screen.getByTestId('kiosk-staff-exit')));
    expect(screen.getByText('1 check-in not sent. Exiting deletes it.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('kiosk-staff-unsent-exit'));
    await act(async () => press('246135'));
    expect(staff.exit).toHaveBeenCalledWith('246135');
  });
});
