import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { STAFF_ACT_COPY } from '../../../shared/copy/staff-sheet.ts';
import { json, problem } from '../../lib/test-utils.tsx';
import { sessionFixture } from '../boot/session.test-support.ts';
import { createInputClaims, type InputClaims } from '../input/claim.ts';
import { STAFF_HOLD_MS, STAFF_SHEET_IDLE_MS } from '../staff-sheet/idle.ts';
import { StaffEntry } from './staff-entry.tsx';

const held = vi.hoisted(() => ({ claims: null as InputClaims | null }));
vi.mock('../boot/use-badge-input.ts', async (orig) => ({
  ...(await orig<typeof import('../boot/use-badge-input.ts')>()),
  useSignInClaims: () => held.claims,
  useBadgeInput: () => ({ nfc: false }),
}));

const GRANT = '01900000-0000-7000-8000-0000000000a1';
const PATH = '/api/v1/scan/screen/act';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function stub(handlers: Record<string, () => Response>) {
  const seen: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://localhost').pathname;
      seen.push(path);
      return handlers[path]?.() ?? problem(404, 'not_found', 'Not found.');
    }),
  );
  return seen;
}

async function mount(onOpenChange?: (open: boolean) => void) {
  const { createScanApi } = await import('../api/scan-api.ts');
  const { badgeClock } = await import('../boot/use-badge-input.ts');
  held.claims = createInputClaims({ origins: [], clock: badgeClock, ids: { id: () => 's' } });
  const props = { onPauseToggle: vi.fn(), onReload: vi.fn() };
  render(
    <StaffEntry
      session={sessionFixture()}
      api={createScanApi({ csrf: () => undefined })}
      paused={false}
      online
      force
      {...(onOpenChange ? { onOpenChange } : {})}
      {...props}
    />,
  );
  fireEvent.pointerDown(screen.getByTestId('ssheet-hotspot'));
  act(() => void vi.advanceTimersByTime(STAFF_HOLD_MS + 1));
  return { ...props, badge: () => held.claims?.route({ method: 'wedge', code: 'BADGE-CODE-1' }) };
}

describe('Marquee staff acts', () => {
  it('applies Pause only after the grant is redeemed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const seen = stub({
      [`${PATH}/read`]: () => json({ grant: GRANT, expiresAt: Date.now() + 20_000 }),
      [PATH]: () => json({ ok: true, act: 'pause' }),
    });
    const t = await mount();
    fireEvent.click(screen.getByTestId('mq-staff-pause'));
    expect(t.onPauseToggle).not.toHaveBeenCalled();
    t.badge();
    await waitFor(() => expect(t.onPauseToggle).toHaveBeenCalledTimes(1));
    expect(seen).toEqual([`${PATH}/read`, PATH]);
    expect(screen.queryByTestId('mq-staff-menu')).toBeNull();
  });

  it('applies Reload after the PIN step', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const seen = stub({
      [`${PATH}/read`]: () =>
        json({ grant: GRANT, expiresAt: Date.now() + 20_000, needsPin: true }),
      [`${PATH}/pin`]: () => json({ grant: GRANT, expiresAt: Date.now() + 20_000 }),
      [PATH]: () => json({ ok: true, act: 'reload' }),
    });
    const t = await mount();
    fireEvent.click(screen.getByTestId('mq-staff-reload'));
    t.badge();
    await waitFor(() => expect(screen.getByTestId('mq-staff-pin')).toBeTruthy());
    expect(t.onReload).not.toHaveBeenCalled();
    for (const d of ['1', '2', '3', '4', '5', '6'])
      fireEvent.click(screen.getByRole('button', { name: d }));
    await waitFor(() => expect(t.onReload).toHaveBeenCalledTimes(1));
    expect(seen).toEqual([`${PATH}/read`, `${PATH}/pin`, PATH]);
  });

  it('shows the refusal and applies nothing when the grant is spent', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stub({
      [`${PATH}/read`]: () => json({ grant: GRANT, expiresAt: 1 }),
      [PATH]: () => problem(400, 'BADGE_CHALLENGE_INVALID', 'Scan the badge again.'),
    });
    const t = await mount();
    fireEvent.click(screen.getByTestId('mq-staff-pause'));
    t.badge();
    await waitFor(() => expect(screen.getByText(STAFF_ACT_COPY.again)).toBeTruthy());
    expect(t.onPauseToggle).not.toHaveBeenCalled();
    expect(screen.getByTestId('mq-staff-menu')).toBeTruthy();
  });

  it('cancels an act asked for after a busy refusal', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stub({});
    await mount();
    const other = held.claims?.acquire('badge', { read: () => undefined, reset: () => undefined });
    fireEvent.click(screen.getByTestId('mq-staff-pause'));
    expect(screen.getByTestId('mq-staff-menu')).toBeTruthy();
    other?.();
    fireEvent.click(screen.getByTestId('mq-staff-pause'));
    expect(screen.getByTestId('mq-staff-pin')).toBeTruthy();
    expect(held.claims?.held()).toBe(true);
    fireEvent.click(screen.getByTestId('mq-staff-cancel'));
    expect(screen.getByTestId('mq-staff-menu')).toBeTruthy();
    expect(held.claims?.held()).toBe(false);
  });

  it('closes after 20 s without a touch', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stub({});
    const t = await mount();
    fireEvent.click(screen.getByTestId('mq-staff-pause'));
    expect(screen.getByTestId('mq-staff-pin')).toBeTruthy();
    act(() => void vi.advanceTimersByTime(STAFF_SHEET_IDLE_MS + 1));
    expect(screen.queryByTestId('mq-staff-pin')).toBeNull();
    expect(screen.getByTestId('ssheet-hotspot')).toBeTruthy();
    expect(t.onPauseToggle).not.toHaveBeenCalled();
  });

  it('reports the sheet open, then closed, through onOpenChange', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stub({});
    const seen: boolean[] = [];
    await mount((open) => seen.push(open));
    expect(seen).toEqual([false, true]);
    fireEvent.click(screen.getByRole('button', { name: KIOSK_COPY.staff.done }));
    expect(seen).toEqual([false, true, false]);
  });
});
