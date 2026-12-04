import { QueryClient } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { CoreProviders } from '../../lib/core-providers.tsx';
import { installDomShims } from '../../lib/test-utils.tsx';
import { createScanApi } from '../api/scan-api.ts';
import { createInputClaims, type InputClaims } from '../input/claim.ts';
import type { CameraStatus } from '../machine/types.ts';
import { sessionFixture } from './session.test-support.ts';
import { StaffSignIn, signInMethods } from './staff-sign-in.tsx';
import { SHAKE_MS } from './use-badge-sign-in.ts';

installDomShims();

const held: { claims: InputClaims | null } = { claims: null };
const input = vi.hoisted(() => ({
  nfc: false,
  tapToRead: null as (() => void) | null,
  onCamera: undefined as ((status: CameraStatus) => void) | undefined,
}));
vi.mock('./use-badge-input.ts', async (load) => {
  const real = await load<typeof import('./use-badge-input.ts')>();
  return {
    ...real,
    useSignInClaims: () => {
      held.claims ??= createInputClaims({
        origins: ['https://scan.test'],
        clock: real.badgeClock,
        ids: { id: () => `t-${Math.random()}` },
      });
      return held.claims;
    },
    useBadgeInput: (
      _c: unknown,
      _s: unknown,
      _v: unknown,
      _a: boolean,
      onCamera: (status: CameraStatus) => void,
    ) => {
      input.onCamera = onCamera;
      return { nfc: input.nfc, tapToRead: input.tapToRead };
    },
  };
});

afterEach(() => {
  held.claims?.dispose();
  held.claims = null;
  input.nfc = false;
  input.tapToRead = null;
  vi.useRealTimers();
});

const CODE = 'PBR1G-SECRETREAD-123456';
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const pinRequired = () =>
  json(401, {
    code: 'BADGE_PIN_REQUIRED',
    title: 'PIN',
    challenge: 'c1',
    expiresAt: Date.now() + 60_000,
  });
const signedSession = () =>
  sessionFixture({
    staff: {
      id: '01900000-0000-7000-8000-000000000002',
      name: 'Ada',
      role: 'door',
      assurance: { level: 'top', via: { factor: 'rolling', pin: 'personal' } },
    },
  });

function badgeSession(signIn: AssuranceLevel = 'medium'): ScanSession {
  return sessionFixture({
    state: 'staff_required',
    badges: true,
    levels: { signIn, approve: 'high', access: 'low' },
  });
}

function mount(handler: (url: string) => Response, session = badgeSession()) {
  const calls: string[] = [];
  const bodies: string[] = [];
  const api = createScanApi({
    fetch: (async (url: string, init?: RequestInit) => {
      calls.push(url);
      bodies.push(typeof init?.body === 'string' ? init.body : '');
      return handler(url);
    }) as unknown as typeof fetch,
    csrf: () => 'c',
    sleep: async () => {},
    refreshConfig: async () => {},
  });
  const refetch = vi.fn(async () => {});
  const view = render(
    <CoreProviders queryClient={new QueryClient()}>
      <StaffSignIn session={session} api={api} refetch={refetch} />
    </CoreProviders>,
  );
  return { calls, bodies, refetch, unmount: view.unmount };
}

const present = () => act(() => void held.claims?.route({ method: 'wedge', code: CODE }));
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));
const tick = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const dots = () =>
  document.querySelectorAll('[data-testid="scan-badge-pin"] .scan-pin-dots [data-filled]').length;

describe('signInMethods', () => {
  it('offers rows by the signIn minimum', () => {
    expect(signInMethods(badgeSession('medium'))).toEqual({ badge: true, pin: true });
    expect(signInMethods(badgeSession('high'))).toEqual({ badge: true, pin: false });
    expect(signInMethods(badgeSession('top'))).toEqual({ badge: false, pin: false });
  });
});

describe('badge sign-in sheet', () => {
  it('shows only the rows that meet signIn, and a note when none does', () => {
    mount(() => json(500, {}), badgeSession('high'));
    expect(screen.getByTestId('scan-badge-use')).toBeInTheDocument();
    expect(screen.queryByTestId('scan-badge-pin-row')).toBeNull();
  });

  it('at top, the plain refusal and neither row', () => {
    mount(() => json(500, {}), badgeSession('top'));
    expect(screen.getByTestId('scan-badge-refused')).toBeInTheDocument();
    expect(screen.getByText(COPY.cantSignIn)).toBeInTheDocument();
    expect(screen.queryByTestId('scan-badge-use')).toBeNull();
    expect(screen.queryByTestId('scan-badge-pin-row')).toBeNull();
  });

  it('badge, PIN, signed in: the PIN group is secret and the session takes over', async () => {
    const user = userEvent.setup();
    const t = mount((url) =>
      url.endsWith('/staff/badge') ? pinRequired() : json(200, signedSession()),
    );
    await user.click(screen.getByTestId('scan-badge-use'));
    expect(screen.getByTestId('scan-badge-listen')).toBeInTheDocument();
    present();
    await flush();
    const tray = await screen.findByTestId('scan-badge-pin');
    expect(tray.querySelector('[data-secret-input]')).not.toBeNull();
    for (const d of '482193') await user.click(screen.getByRole('button', { name: d }));
    expect(await screen.findByTestId('scan-badge-signed')).toBeInTheDocument();
    expect(t.calls.map((u) => u.replace(/^.*\/scan/, ''))).toEqual([
      '/staff/badge',
      '/staff/badge/pin',
    ]);
  });

  it('a wrong PIN shakes, then listens again with a red line; the next PIN goes alone', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const t = mount((url) =>
      url.endsWith('/staff/badge')
        ? pinRequired()
        : json(422, { code: 'PIN_INVALID', title: 'Wrong PIN', status: 422 }),
    );
    await user.click(screen.getByTestId('scan-badge-use'));
    present();
    await tick();
    for (const d of '000000') await user.click(screen.getByRole('button', { name: d }));
    await tick();
    await tick(SHAKE_MS);
    expect(screen.getByTestId('scan-badge-listen')).toBeInTheDocument();
    expect(screen.getByText(COPY.wrongPin)).toBeInTheDocument();
    present();
    await tick();
    expect(dots()).toBe(0);
    for (const d of '482193') await user.click(screen.getByRole('button', { name: d }));
    await tick();
    expect(t.bodies.filter((b) => b.includes('"pin"'))).toEqual([
      JSON.stringify({ challenge: 'c1', pin: '000000' }),
      JSON.stringify({ challenge: 'c1', pin: '482193' }),
    ]);
    expect(document.body.textContent).not.toMatch(/000000|482193/);
  });

  it('a PIN keyed then cancelled is wiped: the next tray starts empty', async () => {
    const user = userEvent.setup();
    mount(() => pinRequired());
    await user.click(screen.getByTestId('scan-badge-use'));
    present();
    await flush();
    await screen.findByTestId('scan-badge-pin');
    for (const d of '123') await user.click(screen.getByRole('button', { name: d }));
    expect(dots()).toBe(3);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('scan-badge-pin')).toBeNull();
    expect(held.claims?.held()).toBe(false);
    await user.click(screen.getByTestId('scan-badge-use'));
    present();
    await flush();
    await screen.findByTestId('scan-badge-pin');
    expect(dots()).toBe(0);
  });

  it('unmounting mid-PIN ends the flow: the input is released and nothing is sent', async () => {
    const user = userEvent.setup();
    const t = mount(() => pinRequired());
    await user.click(screen.getByTestId('scan-badge-use'));
    present();
    await flush();
    await screen.findByTestId('scan-badge-pin');
    for (const d of '12345') await user.click(screen.getByRole('button', { name: d }));
    t.unmount();
    expect(held.claims?.held()).toBe(false);
    expect(t.bodies.some((b) => b.includes('"pin"'))).toBe(false);
  });

  it('shows the NFC glyph only while NFC is live, and Tap to read when the app reads one at a time', async () => {
    const user = userEvent.setup();
    mount(() => json(500, {}));
    await user.click(screen.getByTestId('scan-badge-use'));
    expect(screen.queryByTestId('scan-badge-nfc')).toBeNull();
    expect(screen.queryByTestId('scan-badge-tap')).toBeNull();
    cleanup();
    input.nfc = true;
    input.tapToRead = vi.fn();
    mount(() => json(500, {}));
    await user.click(screen.getByTestId('scan-badge-use'));
    expect(screen.getByTestId('scan-badge-nfc')).toBeInTheDocument();
    await user.click(screen.getByTestId('scan-badge-tap'));
    expect(input.tapToRead).toHaveBeenCalledTimes(1);
  });

  it('a camera that cannot open, with no NFC, goes to Name and PIN', async () => {
    const user = userEvent.setup();
    mount(() => json(500, {}));
    await user.click(screen.getByTestId('scan-badge-use'));
    act(() => input.onCamera?.('blocked'));
    expect(screen.queryByTestId('scan-badge-listen')).toBeNull();
    expect(screen.queryByTestId('scan-badge-sheet')).toBeNull();
  });

  it('a used code keeps listening with a gold line', async () => {
    const user = userEvent.setup();
    mount(() => json(409, { code: 'BADGE_CODE_USED', title: 'Used', status: 409 }));
    await user.click(screen.getByTestId('scan-badge-use'));
    present();
    await flush();
    expect(await screen.findByText(COPY.codeUsed)).toBeInTheDocument();
    expect(screen.getByTestId('scan-badge-listen')).toBeInTheDocument();
  });
});
