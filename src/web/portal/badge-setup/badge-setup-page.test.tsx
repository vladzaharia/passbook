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

  it('resumes at Code when there is no held code', async () => {
    mocks.take.mockReturnValue(null);
    await renderApp(ROUTE, { handlers: { '/api/v1/me/badges': () => json(badge('pin')) } });
    expect(await screen.findByLabelText(BADGE_SETUP_COPY.codeTitle)).toBeVisible();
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
    expect(await screen.findAllByText(BADGE_SETUP_COPY.doneReady)).not.toHaveLength(0);
    expect(screen.getByText(BADGE_SETUP_COPY.doneHint)).toBeVisible();
  });

  it('asks before Not me and sends the badge once confirmed', async () => {
    mocks.take.mockReturnValue(null);
    const user = userEvent.setup();
    const sent = vi.fn();
    await renderApp(ROUTE, {
      handlers: {
        '/api/v1/me/badges': () => json(badge('pin')),
        '/api/v1/me/badges/0192f3a0-7c1a-7000-8000-000000000002/not-me': (_url, init) => {
          sent(JSON.parse(String(init?.body)));
          return json({ ok: true });
        },
      },
    });
    await user.click(await screen.findByRole('button', { name: SCAN_BADGE_COPY.notMe }));
    const dialog = await screen.findByRole('alertdialog');
    expect(sent).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: SCAN_BADGE_COPY.notMe }));
    await waitFor(() => expect(sent).toHaveBeenCalledWith({ badgeId: ID }));
  });
});
