import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PassSetup } from '@/shared/contracts/pass-setup.ts';
import type { WalletEnrolment } from '@/shared/contracts/wallet-providers.ts';
import { channelOf, enrolmentOf, readyFacts, viewOf } from '@/shared/pass-setup-test-fixtures.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { dismissStepUp, pendingStepUp } from '@/web/lib/step-up.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { credential, enrolment } from '../wallet-accounts/wallet-accounts-test-fixtures.ts';

beforeEach(() => {
  resetModeForTests();
  setMode('test');
});
afterEach(() => {
  resetModeForTests();
  dismissStepUp();
});

const READY: Partial<WalletEnrolment> = {
  source: 'platform',
  state: 'off',
  prerequisites: { check: true },
  issuance: { state: 'enabled' },
};

const SAVED = { diff: [], impact: { passesToUpdate: 0, channelStops: [], enrolments: [] } };

function view(over: Partial<WalletEnrolment> = {}, blocked = false): PassSetup {
  const f = readyFacts();
  f.channels.google = channelOf(blocked ? { level: 'org', reason: 'off' } : undefined, {
    account: enrolmentOf('google', { ...READY, ...over }),
  });
  return viewOf(f);
}

interface Options {
  blocked?: boolean;
  manage?: boolean;
  patch?: (body: unknown) => Response;
}

async function render(over: Partial<WalletEnrolment>, opts: Options = {}) {
  const caps = opts.manage === false ? ['org:read', 'integrations:read'] : undefined;
  const user = userEvent.setup();
  await renderApp('/admin/o/o1/brand', {
    session: 'user',
    memberships: [
      membershipFixture('o1', {
        orgName: 'North',
        ...(caps ? { capabilities: caps as never } : {}),
      }),
    ],
    handlers: {
      '/api/v1/orgs/o1/pass-setup': (_url, init) =>
        init?.method === 'PATCH' && opts.patch
          ? opts.patch(JSON.parse(String(init.body)))
          : json(view(over, opts.blocked)),
      '/api/v1/wallet-identities': () => json({ items: [], nextCursor: null }),
      '/api/v1/orgs/o1/wallet-enrolments': () =>
        json({ items: [enrolment({ ...READY, ...over })], nextCursor: null }),
      '/api/v1/orgs/o1/wallet-credentials': () => json({ items: [credential()], nextCursor: null }),
    },
  });
  await user.click(await screen.findByRole('button', { name: /^Google Wallet/ }));
  await screen.findByRole('region', { name: /^Google Wallet/ });
  return user;
}

describe('Turn on a ready wallet account', () => {
  it('shows for an off, ready account on an allowed channel and sends the wallet-only patch', async () => {
    let body: unknown;
    const user = await render(
      {},
      {
        patch: (b) => {
          body = b;
          return json({ dryRun: false, view: view({ state: 'on' }), ...SAVED });
        },
      },
    );
    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    await waitFor(() =>
      expect(body).toEqual({ expectedRevision: 'r1', channels: { google: 'allowed' } }),
    );
  });

  it('asks to try again when the page changed', async () => {
    const user = await render({}, { patch: () => problem(409, 'PASS_SETUP_CHANGED', 'Changed.') });
    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText('The page changed. Try again.')).toBeVisible();
  });

  it('asks for a fresh sign-in when the API answers step-up, without an error toast', async () => {
    const user = await render(
      {},
      { patch: () => problem(403, 'STEP_UP_REQUIRED', 'Sign in again to continue.') },
    );
    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    await waitFor(() => expect(pendingStepUp()).not.toBeNull());
    expect(screen.queryByText('The page changed. Try again.')).toBeNull();
    expect(screen.queryByText(/is not ready/)).toBeNull();
  });

  it('says so when the server leaves the account off', async () => {
    const user = await render({}, { patch: () => json({ dryRun: false, view: view(), ...SAVED }) });
    await user.click(await screen.findByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText(/Google Wallet is not ready/)).toBeVisible();
  });

  it.each([
    ['the account is on', { state: 'on' as const }, {}],
    ['the check has not passed', { prerequisites: { check: false } }, {}],
    ['no source is picked', { source: null }, {}],
    [
      'the wallet is not released',
      { issuance: { state: 'disabled' as const, reason: 'not_released' as const } },
      {},
    ],
    ['the member cannot manage', {}, { manage: false }],
    ['the channel is not allowed', {}, { blocked: true }],
  ])('is hidden when %s', async (_name, over, opts) => {
    await render(over, opts);
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
  });
});
