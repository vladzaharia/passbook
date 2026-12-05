import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { dismissStepUp } from '@/web/lib/step-up.ts';
import {
  type FetchHandler,
  json,
  membershipFixture,
  problem,
  renderApp,
} from '@/web/lib/test-utils.tsx';
import { memoryStorage, northwind, otherHandlers, person } from '../staff-test-fixtures.ts';
import { CODE, onboarding, staffBadge } from './badge-fixtures.ts';
import { PRINTING_CLASS } from './setup-card.tsx';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  dismissStepUp();
  resetModeForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.classList.remove(PRINTING_CLASS);
});

const BADGES = '/api/v1/scan-staff/staff-1/badges';
const readOnly = membershipFixture('o1', {
  orgName: 'Northwind',
  orgSlug: 'northwind',
  capabilities: ['org:read', 'scanning:read'],
});

function open(handlers: Record<string, FetchHandler> = {}, membership = northwind) {
  return renderApp('/admin/scanning?tab=staff&staffId=staff-1', {
    session: 'admin',
    memberships: [membership],
    selectedOrg: 'o1',
    handlers: {
      ...otherHandlers,
      '/api/v1/scan-staff': () => json({ items: [person()] }),
      [BADGES]: () => json({ items: [staffBadge()] }),
      ...handlers,
    },
  });
}

describe('Staff badge deep link', () => {
  it('finds a person past the first page of the list', async () => {
    const pages: string[] = [];
    await open({
      '/api/v1/scan-staff': (url) => {
        const cursor = url.searchParams.get('cursor');
        pages.push(cursor ?? 'first');
        return cursor === 'p2'
          ? json({ items: [person()], nextCursor: null })
          : json({ items: [person({ id: 'staff-2', name: 'Ada L.' })], nextCursor: 'p2' });
      },
    });
    const sheet = await screen.findByRole('dialog', { name: 'Sam K.' });
    expect(await within(sheet).findByText('Crew badge')).toBeInTheDocument();
    expect(pages).toContain('p2');
  });

  it('says so when the linked person is not in the organization', async () => {
    await open({ '/api/v1/scan-staff': () => json({ items: [], nextCursor: null }) });
    expect(
      await screen.findByText('This staff member is not in this organization.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Sam K.' })).toBeNull();
  });

  it('shows badge state read-only for scanning:read', async () => {
    await open({}, readOnly);
    const sheet = await screen.findByRole('dialog', { name: 'Sam K.' });
    expect(await within(sheet).findByText('Crew badge')).toBeInTheDocument();
    expect(
      within(sheet).queryAllByRole('button', { name: /code|invite|unlink|link badge/i }),
    ).toEqual([]);
  });

  it('marks the body only while the card prints', async () => {
    let during = false;
    vi.spyOn(window, 'print').mockImplementation(() => {
      during = document.body.classList.contains(PRINTING_CLASS);
    });
    const { unmount } = await open({
      [`${BADGES}/badge-1/setup-code`]: () =>
        json({ setupCode: CODE, setupExpiresAt: 1_800_600_000_000 }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New code' }));
    const dialog = await screen.findByRole('dialog', { name: /code/i });
    await user.click(within(dialog).getByRole('button', { name: /print/i }));
    expect(during).toBe(true);
    window.dispatchEvent(new Event('afterprint'));
    expect(document.body.classList.contains(PRINTING_CLASS)).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: /print/i }));
    expect(document.body.classList.contains(PRINTING_CLASS)).toBe(true);
    unmount();
    expect(document.body.classList.contains(PRINTING_CLASS)).toBe(false);
  });

  it('leaves a reset needing step-up to the step-up dialog alone', async () => {
    await open({
      [BADGES]: () =>
        json({ items: [staffBadge({ onboarding: onboarding({ state: 'ready', pinSetAt: 1 }) })] }),
      '/api/v1/scan-staff/staff-1/badge-pin/reset': () =>
        problem(403, 'STEP_UP_REQUIRED', 'Sign in again to confirm it is you.'),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New code' }));
    const confirm = await screen.findByRole('alertdialog', { name: /Reset/ });
    await user.click(within(confirm).getByRole('button', { name: 'Reset and new code' }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Reset and new code' })).toBeNull(),
    );
  });
});
