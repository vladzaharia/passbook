import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QUAD_COPY } from '@/shared/copy/quad.ts';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, problem, renderApp } from '@/web/lib/test-utils.tsx';
import { memoryStorage, northwind, otherHandlers } from '../staff-test-fixtures.ts';

const C = QUAD_COPY.reset;
beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  resetModeForTests();
  vi.unstubAllGlobals();
});

const status = (done: number, finishedAt: number | null) => ({
  id: 'r1',
  mode: 'live',
  total: 3,
  done,
  failed: 0,
  startedAt: 1,
  finishedAt,
});

function open(post: () => Response, memberships = [northwind]) {
  return renderApp('/admin/scanning?tab=settings', {
    session: 'admin',
    memberships,
    selectedOrg: 'o1',
    handlers: {
      ...otherHandlers,
      '/api/v1/scan-staff': () => json({ items: [] }),
      '/api/v1/settings': () => json({ items: [] }),
      '/api/v1/orgs/o1/quad-codes/reset': (_url, init) =>
        init?.method === 'POST' ? post() : json({ reset: status(3, 2) }),
    },
  });
}

describe('reset QuadCodes', () => {
  it('confirms in words, starts the run and says when it is done', async () => {
    open(() => json(status(0, null), 202));
    await userEvent.click(await screen.findByRole('button', { name: C.action }));
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveTextContent(C.description);
    await userEvent.click(screen.getByRole('button', { name: C.confirm }));
    await waitFor(() => expect(screen.getByText(C.done(3))).toBeInTheDocument(), { timeout: 4000 });
  });

  it('shows the refusal when a reset is already running', async () => {
    open(() =>
      problem(409, 'QUAD_RESET_RUNNING', 'QuadCodes are being reset. Wait for it to finish.'),
    );
    await userEvent.click(await screen.findByRole('button', { name: C.action }));
    await userEvent.click(await screen.findByRole('button', { name: C.confirm }));
    expect(await screen.findByText(/Wait for it to finish/)).toBeInTheDocument();
  });

  it('disables the action without the manage capability', async () => {
    open(
      () => json(status(0, null)),
      [
        membershipFixture('o1', {
          orgName: 'Northwind',
          orgSlug: 'northwind',
          capabilities: ['org:read', 'scanning:read'],
        }),
      ],
    );
    expect(await screen.findByRole('button', { name: C.action })).toBeDisabled();
  });
});
