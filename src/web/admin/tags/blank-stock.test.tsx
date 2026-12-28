import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { MODE_HEADER } from '@/shared/contracts/common.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { dismissStepUp, setStepUpSession } from '@/web/lib/step-up.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { calls, page } from './test-fixtures.tsx';

const path = '/api/v1/nfc/orgs/o1/carriers';
const name = 'Register blank card';
afterEach(() => {
  resetModeForTests();
  setStepUpSession(null);
  dismissStepUp();
});

async function setup({
  manage = true,
  mode = 'test',
  hint = '7F3A',
}: {
  manage?: boolean;
  mode?: 'test' | 'live';
  hint?: string;
} = {}) {
  setMode(mode);
  const empty = () => page([]);
  const membership = membershipFixture('o1');
  if (!manage) membership.capabilities = membership.capabilities.filter((c) => c !== 'org:manage');
  const { fetchMock } = await renderApp('/admin/o/o1/scanning?tab=tags', {
    session: 'admin',
    memberships: [membership],
    selectedOrg: 'o1',
    handlers: {
      '/api/v1/scanning-sessions': empty,
      '/api/v1/scan-setups': empty,
      '/api/v1/nfc/tags': empty,
      [path]: () =>
        json({ carrierId: 'c1', state: 'commissioned', generation: 0, hint: hint || undefined }),
    },
  });
  await screen.findByText('No tags yet');
  const user = userEvent.setup();
  async function open() {
    await user.click(screen.getByRole('button', { name }));
    const dialog = within(await screen.findByRole('dialog', { name }));
    const field = dialog.getByRole('textbox', { name: 'Tag ID' });
    const lot = dialog.getByRole('textbox', { name: 'Lot ID' });
    const check = dialog.getByRole('checkbox', { name: 'Verified blank stock' });
    const submit = dialog.getByRole('button', { name: 'Register card' });
    return { field, lot, check, submit };
  }
  return { user, open, posts: () => calls(fetchMock, 'POST', path) };
}

it('checks the full seven-byte tag ID and the lot again after each edit', async () => {
  const { user, open, posts } = await setup();
  const { field, lot, check, submit } = await open();
  expect(field).toBeRequired();
  await user.type(lot, ' Lot-05 ');
  await user.type(field, '04:aa:22:0b');
  await user.click(check);
  expect(submit).toBeDisabled();
  expect(posts()).toHaveLength(0);
  await user.type(field, ':ff:6e:80');
  expect(check).not.toBeChecked();
  await user.click(check);
  await user.type(lot, '6');
  expect(check).not.toBeChecked();
  await user.clear(lot);
  await user.type(lot, ' Lot-06 ');
  await user.click(check);
  await user.click(submit);
  const dialog = within(await screen.findByRole('dialog', { name: 'Test stock registered' }));
  expect(dialog.getByText('code 7 F 3 A')).toBeInTheDocument();
  expect(dialog.queryByRole('textbox')).toBeNull();
  expect(document.body).not.toHaveTextContent(/04:?aa:?22/i);
  expect(posts()).toHaveLength(1);
  const init = posts()[0]?.[1];
  expect(new Headers(init?.headers).get(MODE_HEADER)).toBe('test');
  expect(JSON.parse(String(init?.body))).toEqual({
    blank: { uid: '04AA220BFF6E80' },
    lotId: 'Lot-06',
    condition: 'verified_stock',
  });
  await user.click(dialog.getByRole('button', { name: 'Done' }));
  expect((await open()).field).toHaveValue('');
});

it('never reports a blank stock success without its code', async () => {
  const { user, open } = await setup({ hint: '' });
  const { field, lot, check, submit } = await open();
  await user.type(field, '08112233445566');
  await user.type(lot, 'A');
  await user.click(check);
  await user.click(submit);
  expect(
    await screen.findByText('Card unavailable. Check stock before trying again.'),
  ).toBeVisible();
  expect(screen.queryByText('Test stock registered')).toBeNull();
});

it('hides intake from operators who cannot manage the organization', async () => {
  await setup({ manage: false });
  expect(screen.queryByRole('button', { name })).toBeNull();
});

it('discards the entry when leaving Test', async () => {
  const { open, posts } = await setup();
  await open();
  act(() => setMode('live'));
  expect(screen.queryByRole('dialog', { name })).toBeNull();
  expect(screen.queryByRole('button', { name })).toBeNull();
  expect(posts()).toHaveLength(0);
});
