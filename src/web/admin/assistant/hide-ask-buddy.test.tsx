import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { json, renderApp } from '../../lib/test-utils.tsx';
import { templateSummary } from '../passes/test-fixtures.ts';
import { member, ORG_ID, previewsHandler, statusFixture, statusHandler } from './test-fixtures.ts';

const sayGoodbye = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('../../ui/brand-exit.ts', () => ({ sayGoodbye }));

const handlers = {
  '/api/v1/templates': () => json({ items: [templateSummary()], nextCursor: null }),
  '/api/v1/templates/previews': previewsHandler,
  '/api/v1/assistant/status': statusHandler(statusFixture()),
};

beforeEach(() => {
  sessionStorage.clear();
  sayGoodbye.mockClear();
});

const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
  await waitFor(async () => {
    if (screen.queryByRole('menu')) return;
    await user.click(screen.getByRole('button', { name: 'Account menu' }));
    await screen.findByRole('menu', {}, { timeout: 1500 });
  });
};

describe('Hide Ask Buddy for now', () => {
  it('plays the exit once, hides the entry, keeps it hidden across routes, and Show restores it', async () => {
    const user = userEvent.setup();
    await renderApp(`/admin/o/${ORG_ID}/templates/describe`, {
      session: 'admin',
      memberships: [member()],
      handlers,
    });
    await screen.findByRole('heading', { name: 'Describe the pass' });
    await user.click(screen.getByRole('button', { name: 'Hide for now' }));
    await waitFor(() => expect(sayGoodbye).toHaveBeenCalledTimes(1));
    expect(sayGoodbye).toHaveBeenCalledWith('ask-buddy');
    await screen.findByRole('link', { name: 'Copper card' });
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Ask Buddy' })).toBeNull());
    expect(sessionStorage.getItem('wallet-ask-buddy-hidden')).toBe('1');

    await openMenu(user);
    await user.click(screen.getByRole('menuitem', { name: 'Show Ask Buddy' }));
    expect(sessionStorage.getItem('wallet-ask-buddy-hidden')).toBeNull();
    expect(await screen.findByRole('link', { name: 'Ask Buddy' })).toBeInTheDocument();
  });

  it('does not offer Show while the entry is visible', async () => {
    const user = userEvent.setup();
    await renderApp('/admin/templates', { session: 'admin', memberships: [member()], handlers });
    await screen.findByRole('link', { name: 'Copper card' });
    await openMenu(user);
    expect(screen.queryByRole('menuitem', { name: 'Show Ask Buddy' })).toBeNull();
  });
});
