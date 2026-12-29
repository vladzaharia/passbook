import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { MODE_HEADER } from '@/shared/contracts/common.ts';
import type { TagDetail } from '@/shared/contracts/nfc-tags.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import {
  dismissStepUp,
  runStepUpRetry,
  setStepUpPhase,
  setStepUpSession,
  stepUpState,
} from '@/web/lib/step-up.ts';
import {
  json,
  membershipFixture,
  problem,
  renderApp,
  sessionFixture,
} from '@/web/lib/test-utils.tsx';
import { calls, page, tagFixture } from './test-fixtures.tsx';

const spare: TagDetail = {
  ...tagFixture({ mode: 'test', system: 'uid', state: 'spare', binding: null }),
  canRegisterStock: true,
};
const path = '/api/v1/nfc/orgs/o1/carriers';
const name = 'Register Test stock';
afterEach(() => {
  resetModeForTests();
  setStepUpSession(null);
  dismissStepUp();
});

async function setup({
  tag = spare,
  mode = 'test',
  readOnly = false,
  listed = true,
  refuse = false,
}: {
  tag?: TagDetail;
  mode?: 'live' | 'test';
  readOnly?: boolean;
  listed?: boolean;
  refuse?: boolean;
} = {}) {
  setMode(mode);
  const empty = () => page([]);
  const membership = membershipFixture(
    'o1',
    readOnly
      ? { capabilities: ['org:read', 'passes:read', 'scanning:read', 'scanning:manage'] }
      : {},
  );
  let registered = false;
  const { fetchMock } = await renderApp('/admin/o/o1/scanning?tab=tags&tag=t1', {
    session: 'admin',
    memberships: [membership],
    selectedOrg: 'o1',
    handlers: {
      '/api/v1/scanning-sessions': empty,
      '/api/v1/scan-setups': empty,
      '/api/v1/nfc/tags': () => page(listed ? [tag] : []),
      '/api/v1/nfc/tags/t1': () => json(registered ? { ...tag, canRegisterStock: false } : tag),
      '/api/v1/nfc/tags/t1/history': () => json({ items: [], events: [], nextCursor: null }),
      [path]: () => {
        registered = true;
        return refuse
          ? problem(409, 'CARRIER_CHANGED', 'Card changed')
          : json({ carrierId: 'carrier1', state: 'commissioned', generation: 0 });
      },
    },
  });
  await screen.findByRole('dialog', { name: 'Blue fob' });
  const user = userEvent.setup();
  const prepare = async () => {
    await user.click(await screen.findByRole('button', { name }));
    const dialog = within(await screen.findByRole('dialog', { name }));
    expect(dialog.getByText('•• 7F3A')).toBeInTheDocument();
    const register = dialog.getByRole('button', { name: 'Register card' });
    expect(register).toBeDisabled();
    await user.type(dialog.getByRole('textbox', { name: 'Lot ID' }), ' LOT-05 ');
    expect(register).toBeDisabled();
    await user.click(dialog.getByRole('checkbox', { name: 'Verified stock' }));
    return register;
  };
  return {
    user,
    prepare,
    posts: () => calls(fetchMock, 'POST', path),
    reads: () => calls(fetchMock, 'GET', '/nfc/tags/t1'),
  };
}

it('registers the selected UID in Test stock without assigning it', async () => {
  const { user, prepare, posts, reads } = await setup();
  await user.click(await prepare());
  expect(await screen.findByText('Test stock registered')).toHaveAttribute('role', 'status');
  expect(posts()).toHaveLength(1);
  const init = posts()[0]?.[1];
  expect(new Headers(init?.headers).get(MODE_HEADER)).toBe('test');
  expect(JSON.parse(String(init?.body))).toEqual({
    tagId: 't1',
    lotId: 'LOT-05',
    condition: 'verified_stock',
  });
  expect(screen.queryByRole('button', { name })).toBeNull();
  await waitFor(() => expect(reads()).toHaveLength(2));
  await user.click(
    within(screen.getByRole('dialog', { name: 'Blue fob' })).getByRole('button', { name: 'Close' }),
  );
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Blue fob' })).toBeNull());
  await user.click(screen.getByRole('button', { name: /Blue fob/ }));
  await waitFor(() => expect(reads()).toHaveLength(3));
  expect(await screen.findByRole('dialog', { name: 'Blue fob' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name })).toBeNull();
});

it('shows a refusal without recording a successful registration', async () => {
  const { user, prepare, posts } = await setup({ refuse: true });
  await user.click(await prepare());
  expect(await screen.findByRole('alert')).toHaveTextContent('Card unavailable');
  expect(posts()).toHaveLength(1);
  expect(screen.queryByText('Test stock registered')).toBeNull();
  expect(screen.queryByRole('button', { name })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Register card' })).toBeNull();
});

it.each([
  { tag: { ...spare, canRegisterStock: false } },
  { tag: tagFixture({ mode: 'test', system: 'uid', state: 'spare', binding: null }) },
  { mode: 'live' as const },
  { tag: { ...spare, mode: 'live' as const } },
  { tag: { ...spare, system: 'sun' as const } },
  { tag: { ...spare, state: 'lost' as const } },
  { tag: { ...spare, state: 'assigned' as const } },
  { readOnly: true },
  { listed: false },
])('does not offer registration for ineligible stock or scope %#', async (options) => {
  const { posts } = await setup(options);
  expect(screen.queryByRole('button', { name })).toBeNull();
  expect(posts()).toHaveLength(0);
});

it('discards a deferred step-up when the org switches to Live', async () => {
  const { user, prepare, posts } = await setup();
  const session = sessionFixture('admin', 'magic_link');
  setStepUpSession({ read: () => session, refetch: async () => session });
  await user.click(await prepare());
  await waitFor(() => expect(stepUpState().phase).toBe('asked'));
  act(() => setMode('live'));
  await act(async () => {
    setStepUpPhase('confirmed');
    await runStepUpRetry();
  });
  expect(posts()).toHaveLength(0);
  expect(screen.queryByRole('button', { name })).toBeNull();
});
