import { QueryClient } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AssuranceLevel } from '../../../shared/contracts/assurance.ts';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { SCAN_BADGE_COPY as COPY } from '../../../shared/copy/scan-badges.ts';
import { CoreProviders } from '../../lib/core-providers.tsx';
import { installDomShims } from '../../lib/test-utils.tsx';
import { createScanApi } from '../api/scan-api.ts';
import { createInputClaims, type InputClaims } from '../input/claim.ts';
import { sessionFixture } from './session.test-support.ts';
import { StaffSignIn, signInMethods } from './staff-sign-in.tsx';

installDomShims();

const held: { claims: InputClaims | null } = { claims: null };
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
    useBadgeInput: () => undefined,
  };
});

afterEach(() => {
  held.claims?.dispose();
  held.claims = null;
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
  const api = createScanApi({
    fetch: (async (url: string) => {
      calls.push(url);
      return handler(url);
    }) as unknown as typeof fetch,
    csrf: () => 'c',
    sleep: async () => {},
    refreshConfig: async () => {},
  });
  const refetch = vi.fn(async () => {});
  render(
    <CoreProviders queryClient={new QueryClient()}>
      <StaffSignIn session={session} api={api} refetch={refetch} />
    </CoreProviders>,
  );
  return { calls, refetch };
}

const present = () => act(() => void held.claims?.route({ method: 'wedge', code: CODE }));
const flush = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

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

  it('at top, neither row', () => {
    mount(() => json(500, {}), badgeSession('top'));
    expect(screen.queryByTestId('scan-badge-use')).toBeNull();
    expect(screen.getByText(COPY.needsTop)).toBeInTheDocument();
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

  it('a wrong PIN shakes, then listens again with a red line', async () => {
    const user = userEvent.setup();
    mount((url) =>
      url.endsWith('/staff/badge')
        ? pinRequired()
        : json(422, { code: 'PIN_INVALID', title: 'Wrong PIN', status: 422 }),
    );
    await user.click(screen.getByTestId('scan-badge-use'));
    present();
    await flush();
    await screen.findByTestId('scan-badge-pin');
    for (const d of '000000') await user.click(screen.getByRole('button', { name: d }));
    expect(
      await screen.findByTestId('scan-badge-listen', {}, { timeout: 2000 }),
    ).toBeInTheDocument();
    expect(screen.getByText(COPY.wrongPin)).toBeInTheDocument();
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
