import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BADGE_WIZARD_COPY } from '@/shared/copy/badge-wizard.ts';
import { BADGE_SETUP_COPY, SCAN_BADGE_COPY } from '@/shared/copy/scan-badges.ts';
import { json, problem, renderApp } from '../../lib/test-utils.tsx';
import { passFixture } from '../fixtures.ts';
import { resetHeldCode } from './held-code.ts';

const mocks = vi.hoisted(() => ({ take: vi.fn<() => string | null>() }));
vi.mock('../../lib/setup-code.ts', async (orig) => ({
  ...(await orig<typeof import('../../lib/setup-code.ts')>()),
  takeSetupCode: mocks.take,
}));

const ID = '0192f3a0-7c1a-7000-8000-000000000001';
const ROUTE = `/account/badges/setup?badge=${ID}`;
const badge = (next: 'claim' | 'pin' | 'wallet' | 'done', extra = {}) => ({
  items: [
    {
      badgeId: ID,
      staffId: '0192f3a0-7c1a-7000-8000-000000000002',
      orgName: 'Rain City',
      role: 'door',
      passId: '0192f3a0-7c1a-7000-8000-000000000003',
      pinSet: next === 'wallet' || next === 'done',
      active: true,
      mode: 'live',
      onboarding: { next, setupCodeExpiresAt: null, hasTag: false },
      ...extra,
    },
  ],
});

const PASS = `/api/v1/me/passes/0192f3a0-7c1a-7000-8000-000000000003`;
const NOT_ME = '/api/v1/me/badges/0192f3a0-7c1a-7000-8000-000000000002/not-me';
const PIN = '/api/v1/me/badges/0192f3a0-7c1a-7000-8000-000000000002/pin';

beforeEach(() => {
  resetHeldCode();
  mocks.take.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Badge setup wizard', () => {
  it('prefills a held code once and resumes at the PIN step', async () => {
    mocks.take.mockReturnValueOnce('CFHJ-KMPR');
    await renderApp(ROUTE, { handlers: { '/api/v1/me/badges': () => json(badge('pin')) } });
    expect(await screen.findByLabelText(BADGE_SETUP_COPY.pinTitle)).toBeVisible();
    expect(mocks.take).toHaveBeenCalledTimes(1);
  });

  it('shows the BadgeIn lockup on the PIN step only', async () => {
    mocks.take.mockReturnValueOnce('CFHJ-KMPR');
    const { container } = await renderApp(ROUTE, {
      handlers: { '/api/v1/me/badges': () => json(badge('pin')) },
    });
    await screen.findByLabelText(BADGE_SETUP_COPY.pinTitle);
    const lockup = container.querySelector('[data-brand="badgein"][data-brand-shape="lockup"]');
    expect(lockup).not.toBeNull();
    expect(lockup?.textContent).toBe('BadgeIn');
  });

  it('resumes at Code when there is no held code', async () => {
    mocks.take.mockReturnValue(null);
    await renderApp(ROUTE, { handlers: { '/api/v1/me/badges': () => json(badge('pin')) } });
    expect(await screen.findByLabelText(BADGE_SETUP_COPY.codeTitle)).toBeVisible();
  });

  it('opens the PIN step with no error after Next on Code', async () => {
    mocks.take.mockReturnValue(null);
    const user = userEvent.setup();
    await renderApp(ROUTE, { handlers: { '/api/v1/me/badges': () => json(badge('pin')) } });
    await user.type(await screen.findByLabelText(BADGE_SETUP_COPY.codeTitle), 'CFHJKMPR');
    await user.click(screen.getByRole('button', { name: BADGE_WIZARD_COPY.next }));
    expect(await screen.findByLabelText(BADGE_SETUP_COPY.pinTitle)).toBeVisible();
    expect(screen.queryByText(BADGE_WIZARD_COPY.pinShort)).toBeNull();
  });

  it('sets the PIN with the code, then moves on to Wallet', async () => {
    mocks.take.mockReturnValue('CFHJ-KMPR');
    const user = userEvent.setup();
    const put = vi.fn();
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('pin')),
        [PASS]: () => json(passFixture({ inWallet: true })),
        [PIN]: (_url, init) => {
          put(JSON.parse(String(init?.body)));
          return json({ ok: true });
        },
      },
    });
    await user.type(await screen.findByLabelText(BADGE_SETUP_COPY.pinTitle), '482915');
    await user.type(screen.getByLabelText(BADGE_SETUP_COPY.pinAgain), '482915');
    await user.click(screen.getByRole('button', { name: BADGE_SETUP_COPY.setPin }));
    await waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(put.mock.calls[0]?.[0]).toEqual({
      badgeId: ID,
      setupCode: 'CFHJKMPR',
      pin: '482915',
    });
    expect(await screen.findByText(BADGE_SETUP_COPY.inWallet)).toBeVisible();
  });

  it('says a Test badge saved nothing', async () => {
    mocks.take.mockReturnValue('CFHJ-KMPR');
    const user = userEvent.setup();
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('pin', { mode: 'test' })),
        [PASS]: () => json(passFixture({ inWallet: true })),
        [PIN]: () => json({ ok: true, dryRun: true }),
      },
    });
    await user.type(await screen.findByLabelText(BADGE_SETUP_COPY.pinTitle), '482915');
    await user.type(screen.getByLabelText(BADGE_SETUP_COPY.pinAgain), '482915');
    await user.click(screen.getByRole('button', { name: BADGE_SETUP_COPY.setPin }));
    expect(await screen.findAllByText(BADGE_SETUP_COPY.testBadge)).not.toHaveLength(0);
  });

  it('goes back to Code when the code is refused', async () => {
    mocks.take.mockReturnValue('CFHJ-KMPR');
    const user = userEvent.setup();
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('pin')),
        [PIN]: () => problem(400, 'SETUP_CODE_INVALID', 'No'),
      },
    });
    await user.type(await screen.findByLabelText(BADGE_SETUP_COPY.pinTitle), '482915');
    await user.type(screen.getByLabelText(BADGE_SETUP_COPY.pinAgain), '482915');
    await user.click(screen.getByRole('button', { name: BADGE_SETUP_COPY.setPin }));
    expect(await screen.findByText(BADGE_SETUP_COPY.codeInvalid)).toBeVisible();
  });

  it('holds Next while a claim is pending', async () => {
    mocks.take.mockReturnValue(null);
    await renderApp(ROUTE, { handlers: { '/api/v1/me/badges': () => json(badge('claim')) } });
    expect(await screen.findByText(BADGE_SETUP_COPY.claimPending)).toBeVisible();
    expect(screen.getByRole('button', { name: BADGE_WIZARD_COPY.next })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('shows the Done checklist for a finished badge', async () => {
    mocks.take.mockReturnValue(null);
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('done')),
        [PASS]: () => json(passFixture({ inWallet: true })),
      },
    });
    expect(await screen.findByText(BADGE_SETUP_COPY.doneReady)).toBeVisible();
    expect(screen.getByText(BADGE_SETUP_COPY.doneHint)).toBeVisible();
  });

  it('asks before Not me on Done and sends the badge once confirmed', async () => {
    mocks.take.mockReturnValue(null);
    const user = userEvent.setup();
    const sent = vi.fn();
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('done')),
        [PASS]: () => json(passFixture({ inWallet: true })),
        [NOT_ME]: (_url, init) => {
          sent(JSON.parse(String(init?.body)));
          return json({ ok: true });
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: SCAN_BADGE_COPY.notMe }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(BADGE_WIZARD_COPY.notMeAsk)).toBeVisible();
    expect(sent).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: SCAN_BADGE_COPY.notMe }));
    await waitFor(() => expect(sent).toHaveBeenCalledWith({ badgeId: ID }));
  });

  it('offers no Not me before a PIN is set', async () => {
    mocks.take.mockReturnValue(null);
    await renderApp(ROUTE, { handlers: { '/api/v1/me/badges': () => json(badge('pin')) } });
    await screen.findByLabelText(BADGE_SETUP_COPY.codeTitle);
    expect(screen.queryByRole('button', { name: SCAN_BADGE_COPY.notMe })).toBeNull();
  });

  it('offers no Not me on a Test badge, and does not count its PIN as set', async () => {
    mocks.take.mockReturnValue('CFHJ-KMPR');
    const user = userEvent.setup();
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('pin', { mode: 'test' })),
        [PASS]: () => json(passFixture({ inWallet: true })),
        [PIN]: () => json({ ok: true, dryRun: true }),
      },
    });
    await user.type(await screen.findByLabelText(BADGE_SETUP_COPY.pinTitle), '482915');
    await user.type(screen.getByLabelText(BADGE_SETUP_COPY.pinAgain), '482915');
    await user.click(screen.getByRole('button', { name: BADGE_SETUP_COPY.setPin }));
    await user.click(await screen.findByRole('button', { name: BADGE_WIZARD_COPY.next }));
    await user.click(await screen.findByRole('button', { name: BADGE_WIZARD_COPY.next }));
    expect(await screen.findByText(BADGE_SETUP_COPY.doneAlmost)).toBeVisible();
    expect(screen.queryByRole('button', { name: SCAN_BADGE_COPY.notMe })).toBeNull();
  });

  it('goes back to Code with the expired line', async () => {
    mocks.take.mockReturnValue('CFHJ-KMPR');
    const user = userEvent.setup();
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('pin')),
        [PIN]: () => problem(400, 'SETUP_CODE_EXPIRED', 'Old'),
      },
    });
    await user.type(await screen.findByLabelText(BADGE_SETUP_COPY.pinTitle), '482915');
    await user.type(screen.getByLabelText(BADGE_SETUP_COPY.pinAgain), '482915');
    await user.click(screen.getByRole('button', { name: BADGE_SETUP_COPY.setPin }));
    expect(await screen.findByText(BADGE_SETUP_COPY.codeExpired)).toBeVisible();
  });

  it.each([
    ['the org zone', { timeZone: 'Europe/London' }, /Try again at 8:01\s?PM\./],
    ['Los Angeles with no zone', {}, /Try again at 12:01\s?PM\./],
  ])('stays on the PIN step when it is locked, at a time in %s', async (_, extra, time) => {
    mocks.take.mockReturnValue('CFHJ-KMPR');
    const user = userEvent.setup();
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('pin', extra)),
        [PIN]: () => problem(429, 'PIN_LOCKED', 'Locked'),
      },
    });
    await user.type(await screen.findByLabelText(BADGE_SETUP_COPY.pinTitle), '482915');
    await user.type(screen.getByLabelText(BADGE_SETUP_COPY.pinAgain), '482915');
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 11, 4, 20, 0));
    await user.click(screen.getByRole('button', { name: BADGE_SETUP_COPY.setPin }));
    expect(await screen.findByText(time)).toBeVisible();
    now.mockRestore();
    expect(screen.getByLabelText(BADGE_SETUP_COPY.pinTitle)).toBeVisible();
  });

  it('does not prefill a held code for a second badge', async () => {
    mocks.take.mockReturnValue('CFHJ-KMPR');
    const { heldCode } = await import('./held-code.ts');
    expect(heldCode(ID)).toBe('CFHJ-KMPR');
    expect(heldCode('0192f3a0-7c1a-7000-8000-0000000000ff')).toBeNull();
  });

  it('counts a tag as the wallet step and shows Claimed on Done', async () => {
    mocks.take.mockReturnValue(null);
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () =>
          json(
            badge('done', { onboarding: { next: 'done', setupCodeExpiresAt: null, hasTag: true } }),
          ),
        [PASS]: () => json(passFixture({ inWallet: false })),
      },
    });
    expect(await screen.findByText(BADGE_SETUP_COPY.doneReady)).toBeVisible();
    expect(screen.getByText(BADGE_SETUP_COPY.claimed)).toBeVisible();
  });

  it('keeps Skip, Back, Next in one order, so a phone stacks Next, Back, Skip', async () => {
    mocks.take.mockReturnValue(null);
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('wallet')),
        [PASS]: () => json(passFixture({ inWallet: false })),
      },
    });
    await screen.findByRole('button', { name: BADGE_WIZARD_COPY.skip });
    const { skip, back, next } = BADGE_WIZARD_COPY;
    const order = screen
      .getAllByRole('button')
      .map((b) => b.textContent)
      .filter((t) => t === skip || t === back || t === next);
    expect(order).toEqual([skip, back, next]);
  });
});

describe('Badge setup card and rows', () => {
  const list = () => json({ items: [passFixture()], nextCursor: null, pendingRemovals: [] });

  it('shows Finish badge setup on the home page', async () => {
    await renderApp('/', {
      handlers: { '/api/v1/me/passes': list, '/api/v1/me/badges': () => json(badge('pin')) },
    });
    expect(await screen.findByText(BADGE_SETUP_COPY.finishSetup)).toBeVisible();
  });

  it('shows no card for a finished badge', async () => {
    await renderApp('/', {
      handlers: { '/api/v1/me/passes': list, '/api/v1/me/badges': () => json(badge('done')) },
    });
    await screen.findByText('Rain City', undefined, { timeout: 100 }).catch(() => undefined);
    expect(screen.queryByText(BADGE_SETUP_COPY.finishSetup)).toBeNull();
  });

  it('lists Set up on the Account page for an unfinished badge', async () => {
    await renderApp('/account', { handlers: { '/api/v1/me/badges': () => json(badge('pin')) } });
    expect(await screen.findByText(BADGE_SETUP_COPY.setUp)).toBeVisible();
  });
});
