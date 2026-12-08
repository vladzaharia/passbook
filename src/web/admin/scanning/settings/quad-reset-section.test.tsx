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
  state: 'running',
  startedAt: 1,
  finishedAt,
});

function open(post: () => Response, memberships = [northwind], got = status(3, 2)) {
  return renderApp('/admin/scanning?tab=settings', {
    session: 'admin',
    memberships,
    selectedOrg: 'o1',
    handlers: {
      ...otherHandlers,
      '/api/v1/scan-staff': () => json({ items: [] }),
      '/api/v1/settings': () => json({ items: [] }),
      '/api/v1/orgs/o1/quad-codes/reset': (_url, init) =>
        init?.method === 'POST' ? post() : json({ reset: got }),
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

  it('says when reset opens again after a cooldown refusal', async () => {
    open(() => {
      const res = problem(429, 'QUAD_RESET_COOLDOWN', 'Try again later.');
      res.headers.set('retry-after', '1800');
      return res;
    });
    await userEvent.click(await screen.findByRole('button', { name: C.action }));
    await userEvent.click(await screen.findByRole('button', { name: C.confirm }));
    expect(
      await screen.findByText(/QuadCodes were reset recently\. Reset again after/),
    ).toBeInTheDocument();
  });

  it('shows how many passes kept their old code', async () => {
    open(() => json(status(0, null), 202), [northwind], {
      ...status(3, 2),
      failed: 2,
      state: 'finished_with_failures',
    });
    await userEvent.click(await screen.findByRole('button', { name: C.action }));
    await userEvent.click(await screen.findByRole('button', { name: C.confirm }));
    await waitFor(() => expect(screen.getAllByText(C.kept(2)).length).toBeGreaterThan(0), {
      timeout: 4000,
    });
  });

  it('shows progress of a run already in flight on load', async () => {
    open(() => json(status(0, null)), [northwind], { ...status(1, null), state: 'running' });
    expect(await screen.findByText(C.running(1, 3))).toBeInTheDocument();
  });

  it('keeps the failed count on screen after a finished run', async () => {
    open(() => json(status(0, null)), [northwind], {
      ...status(3, 2),
      failed: 2,
      state: 'finished_with_failures',
    });
    expect(await screen.findByText(C.kept(2))).toBeInTheDocument();
  });

  it('shows the cooldown when the section opens after a recent run', async () => {
    const now = Date.now();
    open(() => json(status(0, null)), [northwind], {
      ...status(3, now),
      startedAt: now - 60_000,
      state: 'done',
    });
    expect(
      await screen.findByText(/QuadCodes were reset recently\. Reset again after/),
    ).toBeInTheDocument();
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
