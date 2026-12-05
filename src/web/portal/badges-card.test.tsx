import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { json, renderApp } from '../lib/test-utils.tsx';
import { passFixture } from './fixtures.ts';

const STAFF = '0192f3a0-7c1a-7000-8000-000000000002';
const PASS = '0192f3a0-7c1a-7000-8000-000000000003';
const badges = {
  items: [
    {
      badgeId: '0192f3a0-7c1a-7000-8000-000000000001',
      staffId: STAFF,
      orgName: 'Rain City',
      role: 'door',
      passId: PASS,
      pinSet: true,
      active: true,
      mode: 'live',
      onboarding: { next: 'done', setupCodeExpiresAt: null, hasTag: false },
    },
  ],
};
const rolling = { intervalS: 60 as const, wallets: [] };
const code = {
  svg: '<svg xmlns="http://www.w3.org/2000/svg"/>',
  refreshInMs: 60_000,
  validForMs: 165_000,
};

afterEach(() => vi.unstubAllGlobals());

describe('Account badges card', () => {
  it('shows the live code and changes the PIN with the current one', async () => {
    const put = vi.fn();
    const user = userEvent.setup();
    await renderApp('/account', {
      handlers: {
        '/api/v1/me/badges': () => json(badges),
        '/api/v1/me/approvals': () => json({ items: [] }),
        [`/api/v1/me/passes/${PASS}`]: () => json(passFixture({ id: PASS, rolling })),
        [`/api/v1/me/passes/${PASS}/code`]: () => json(code),
        [`/api/v1/me/badges/${STAFF}/pin`]: (_url, init) => {
          put(JSON.parse(String(init?.body)));
          return json({ ok: true, dryRun: true });
        },
      },
    });
    expect(await screen.findByRole('img', { name: 'Live code' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Change PIN' }));
    await user.type(await screen.findByLabelText('Current PIN'), '135792');
    await user.type(screen.getByLabelText('New PIN'), '246813');
    await user.click(screen.getAllByRole('button', { name: 'Change PIN' }).at(-1) as HTMLElement);
    await waitFor(() => expect(put).toHaveBeenCalledWith({ current: '135792', pin: '246813' }));
  });

  it('shows no tile for a badge whose pass does not roll', async () => {
    await renderApp('/account', {
      handlers: {
        '/api/v1/me/badges': () => json(badges),
        '/api/v1/me/approvals': () => json({ items: [] }),
        [`/api/v1/me/passes/${PASS}`]: () => json(passFixture({ id: PASS })),
      },
    });
    await screen.findByText('Rain City');
    expect(screen.queryByRole('region', { name: 'Live code' })).toBeNull();
  });

  it.each([
    ['PIN set, wallet step left', true, 'wallet'],
    ['PIN not set', false, 'pin'],
  ] as const)('shows Set up or Change PIN, never both: %s', async (_n, pinSet, next) => {
    const item = {
      ...badges.items[0],
      pinSet,
      onboarding: { next, setupCodeExpiresAt: null, hasTag: false },
    };
    await renderApp('/account', {
      handlers: {
        '/api/v1/me/badges': () => json({ items: [item] }),
        '/api/v1/me/approvals': () => json({ items: [] }),
        [`/api/v1/me/passes/${PASS}`]: () => json(passFixture({ id: PASS })),
      },
    });
    await screen.findByText('Rain City');
    const setUp = screen.queryByRole('link', { name: 'Set up' });
    const change = screen.queryByRole('button', { name: 'Change PIN' });
    expect(Boolean(setUp)).toBe(!pinSet);
    expect(Boolean(change)).toBe(pinSet);
  });
});
