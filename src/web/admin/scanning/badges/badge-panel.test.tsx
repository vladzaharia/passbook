import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { dismissStepUp, stepUpState } from '@/web/lib/step-up.ts';
import {
  type FetchHandler,
  json,
  membershipFixture,
  problem,
  renderApp,
} from '@/web/lib/test-utils.tsx';
import { memoryStorage, northwind, otherHandlers, person } from '../staff-test-fixtures.ts';
import type { StaffBadge } from './badge-api.ts';
import { CODE, onboarding, staffBadge } from './badge-fixtures.ts';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  dismissStepUp();
  resetModeForTests();
  vi.unstubAllGlobals();
});

const BADGES = '/api/v1/scan-staff/staff-1/badges';
const BADGE = `${BADGES}/badge-1`;

async function open(
  badges: StaffBadge[],
  handlers: Record<string, FetchHandler> = {},
  membership = northwind,
) {
  return renderApp('/admin/scanning?tab=staff&staffId=staff-1', {
    session: 'admin',
    memberships: [membership],
    selectedOrg: 'o1',
    handlers: {
      ...otherHandlers,
      '/api/v1/scan-staff': () => json({ items: [person({ badgeState: 'invited' })] }),
      [BADGES]: () => json({ items: badges }),
      ...handlers,
    },
  });
}

const cacheText = (client: Awaited<ReturnType<typeof open>>['queryClient']) =>
  JSON.stringify([
    client
      .getQueryCache()
      .getAll()
      .map((q) => q.state.data),
    client
      .getMutationCache()
      .getAll()
      .map((m) => m.state),
  ]);

describe('Staff badge panel', () => {
  it('opens from ?staffId with the steps and the actions', async () => {
    await open([staffBadge()]);
    const sheet = await screen.findByRole('dialog', { name: 'Sam K.' });
    expect(await within(sheet).findByRole('heading', { name: 'Crew badge' })).toBeInTheDocument();
    expect(within(sheet).getAllByText('Not yet').length).toBeGreaterThan(0);
    for (const name of ['New code', 'Resend invite', 'Unlink'])
      expect(within(sheet).getByRole('button', { name })).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Dismiss review' })).toBeNull();
  });

  it('returns focus to the opening row when the panel closes', async () => {
    await open([staffBadge()]);
    const user = userEvent.setup();
    const sheet = await screen.findByRole('dialog', { name: 'Sam K.' });
    await user.keyboard('{Escape}');
    await waitFor(() => expect(sheet).not.toBeInTheDocument());
    const row = document.querySelector<HTMLElement>('[data-staff-id="staff-1"]');
    expect(row).not.toBeNull();
    await waitFor(() => expect(row).toHaveFocus());
  });

  it('shows a new code once and keeps it out of every cache', async () => {
    const { queryClient } = await open([staffBadge()], {
      [`${BADGE}/setup-code`]: () => json({ setupCode: CODE, setupExpiresAt: 1_800_600_000_000 }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New code' }));
    const dialog = await screen.findByRole('dialog', { name: /code/i });
    expect(within(dialog).getByText(CODE)).toBeInTheDocument();
    expect(within(dialog).getByText('Shown once')).toBeInTheDocument();
    const card = screen.getByTestId('setup-card');
    expect(card.textContent).toContain('Sam');
    expect(cacheText(queryClient)).not.toContain(CODE);
    await user.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryAllByText(CODE)).toHaveLength(0));
    expect(screen.queryByTestId('setup-card')).toBeNull();
  });

  it('resets a set PIN before a new code, after a confirm', async () => {
    let body: unknown;
    await open([staffBadge({ onboarding: onboarding({ state: 'ready', pinSetAt: 1 }) })], {
      '/api/v1/scan-staff/staff-1/badge-pin/reset': async (_url, init) => {
        body = JSON.parse(String(init?.body));
        return json({
          badgePinSet: false,
          setup: { setupCode: CODE, setupExpiresAt: 1_800_600_000_000 },
        });
      },
    });
    const user = userEvent.setup();
    const sheet = await screen.findByRole('dialog', { name: 'Sam K.' });
    expect(within(sheet).queryByRole('button', { name: 'Resend invite' })).toBeNull();
    await user.click(await within(sheet).findByRole('button', { name: 'New code' }));
    await user.click(await screen.findByRole('button', { name: 'Reset and new code' }));
    const dialog = await screen.findByRole('dialog', { name: /code/i });
    expect(within(dialog).getByText(CODE)).toBeInTheDocument();
    expect(body).toEqual({ badgeId: 'badge-1' });
  });

  it('resumes the PIN reset after Polaris ID: the retry reopens the confirm', async () => {
    await open([staffBadge({ onboarding: onboarding({ state: 'ready', pinSetAt: 1 }) })], {
      '/api/v1/scan-staff/staff-1/badge-pin/reset': () =>
        problem(403, 'STEP_UP_REQUIRED', 'Confirm.'),
    });
    const user = userEvent.setup();
    const sheet = await screen.findByRole('dialog', { name: 'Sam K.' });
    await user.click(await within(sheet).findByRole('button', { name: 'New code' }));
    await user.click(await screen.findByRole('button', { name: 'Reset and new code' }));
    await waitFor(() => expect(stepUpState().phase).toBe('asked'));
    expect(screen.queryByRole('button', { name: 'Reset and new code' })).toBeNull();
    await stepUpState().retry?.run();
    expect(await screen.findByRole('button', { name: 'Reset and new code' })).toBeInTheDocument();
  });

  it('says the PIN was reset when the reset returns no code', async () => {
    await open([staffBadge({ onboarding: onboarding({ state: 'ready', pinSetAt: 1 }) })], {
      '/api/v1/scan-staff/staff-1/badge-pin/reset': () => json({ badgePinSet: false }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New code' }));
    await user.click(await screen.findByRole('button', { name: 'Reset and new code' }));
    const dialog = await screen.findByRole('dialog', { name: /code/i });
    expect(within(dialog).getByText('PIN reset. Use New code.')).toBeInTheDocument();
    expect(within(dialog).queryByText('PIN already set. No code needed.')).toBeNull();
  });

  it('drops the code and the card when the page unmounts', async () => {
    const { unmount } = await open([staffBadge()], {
      [`${BADGE}/setup-code`]: () => json({ setupCode: CODE, setupExpiresAt: 1_800_600_000_000 }),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'New code' }));
    expect(await screen.findByTestId('setup-card')).toBeInTheDocument();
    unmount();
    expect(document.body.textContent).not.toContain(CODE);
    expect(screen.queryByTestId('setup-card')).toBeNull();
  });

  it('says when the daily invite limit is reached', async () => {
    await open([staffBadge()], {
      [`${BADGE}/invite`]: () => problem(429, 'RATE_LIMITED', 'Too many invites.'),
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Resend invite' }));
    expect(
      await screen.findByText('Invite limit reached. Try again tomorrow.'),
    ).toBeInTheDocument();
  });

  it('dismisses a Not me review after a confirm', async () => {
    let dismissed = false;
    await open([staffBadge({ onboarding: onboarding({ state: 'review', review: true }) })], {
      [`${BADGE}/review/dismiss`]: () => {
        dismissed = true;
        return json({ ok: true });
      },
    });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Dismiss review' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Dismiss review' }));
    await waitFor(() => expect(dismissed).toBe(true));
  });

  it('hides link and code actions without org:manage', async () => {
    await open(
      [staffBadge()],
      {},
      membershipFixture('o1', {
        orgName: 'Northwind',
        orgSlug: 'northwind',
        capabilities: ['org:read', 'scanning:read', 'scanning:manage'],
      }),
    );
    const sheet = await screen.findByRole('dialog', { name: 'Sam K.' });
    expect(await within(sheet).findByRole('button', { name: 'Resend invite' })).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'New code' })).toBeNull();
  });

  it('offers Link badge to a person with none', async () => {
    await open([]);
    const sheet = await screen.findByRole('dialog', { name: 'Sam K.' });
    expect(await within(sheet).findByText('No badge')).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: 'Link badge' })).toBeInTheDocument();
  });
});
