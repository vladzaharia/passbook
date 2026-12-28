import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { dismissStepUp, runStepUpRetry, setStepUpPhase, stepUpState } from '@/web/lib/step-up.ts';
import {
  json,
  membershipFixture,
  problem,
  renderApp,
  sessionFixture,
} from '@/web/lib/test-utils.tsx';
import {
  memoryStorage,
  northwind,
  openAction,
  otherHandlers,
  person,
} from './staff-test-fixtures.ts';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  dismissStepUp();
  resetModeForTests();
  vi.unstubAllGlobals();
});
const path = '/api/v1/scan-staff/staff-1/desk-permissions';
const empty = { mayOpen: false, mayReset: false, maySkip: false, revision: 0 };
async function page(handler: (url: URL, init?: RequestInit) => Response, membership = northwind) {
  return renderApp('/admin/scanning?tab=staff&orgId=o1', {
    session: 'admin',
    memberships: [membership],
    selectedOrg: 'o1',
    handlers: {
      ...otherHandlers,
      '/api/v1/scan-staff': () => json({ items: [person()] }),
      [path]: handler,
    },
  });
}

it('offers Test administrators explicit denied defaults and saves all four grants with the revision', async () => {
  setMode('test');
  const calls: { method?: string; url: URL; body?: unknown; mode: string | null }[] = [];
  await page((url, init) => {
    calls.push({
      method: init?.method,
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      mode: new Headers(init?.headers).get('x-passbook-mode'),
    });
    return json(
      init?.method === 'PUT' ? { ...(calls.at(-1)?.body as object), revision: 1 } : empty,
    );
  });
  await openAction('Sam K.', 'Desk permissions');
  const dialog = await screen.findByRole('dialog', { name: 'Desk permissions · Sam K.' });
  const user = userEvent.setup();
  for (const label of ['Open review', 'Reset request', 'Skip check', 'Card-only review']) {
    const input = await within(dialog).findByRole('switch', { name: label });
    expect(input).not.toBeChecked();
  }
  await user.click(within(dialog).getByRole('switch', { name: 'Open review' }));
  await user.click(within(dialog).getByRole('switch', { name: 'Card-only review' }));
  await user.click(within(dialog).getByRole('button', { name: 'Save permissions' }));
  await waitFor(() => expect(calls.filter((call) => call.method === 'PUT')).toHaveLength(1));
  expect(calls.at(-1)?.body).toEqual({
    mayOpen: true,
    mayReset: false,
    maySkip: false,
    mayCard: true,
    revision: 0,
  });
  expect(
    calls.every((call) => call.url.searchParams.get('orgId') === 'o1' && call.mode === 'test'),
  ).toBe(true);
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Desk permissions · Sam K.' })).toBeNull(),
  );
});

it('hides the action in Live and from staff without management permission', async () => {
  await page(() => json(empty));
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Actions for Sam K.' }));
  expect(screen.queryByRole('menuitem', { name: 'Desk permissions' })).toBeNull();
});

it('does not show staff actions to a read-only member', async () => {
  setMode('test');
  await page(() => json(empty), membershipFixture('o1', { capabilities: ['scanning:read'] }));
  expect(await screen.findByText('Sam K.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Actions for Sam K.' })).toBeNull();
});

it('reloads a conflicting revision before accepting another save', async () => {
  setMode('test');
  let gets = 0;
  const bodies: unknown[] = [];
  await page((_url, init) => {
    if (init?.method !== 'PUT')
      return json(++gets === 1 ? empty : { ...empty, mayReset: true, revision: 2 });
    bodies.push(JSON.parse(String(init.body)));
    return bodies.length === 1
      ? problem(409, 'PROFILE_DESK_CHANGED', 'Changed.')
      : json({ ...(bodies.at(-1) as object), revision: 3 });
  });
  await openAction('Sam K.', 'Desk permissions');
  const user = userEvent.setup();
  await user.click(await screen.findByRole('switch', { name: 'Open review' }));
  await user.click(screen.getByRole('button', { name: 'Save permissions' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Permissions changed');
  expect(await screen.findByRole('switch', { name: 'Reset request' })).toBeChecked();
  expect(screen.getByRole('switch', { name: 'Open review' })).not.toBeChecked();
  await user.click(screen.getByRole('switch', { name: 'Open review' }));
  await user.click(screen.getByRole('button', { name: 'Save permissions' }));
  await waitFor(() => expect(bodies).toHaveLength(2));
  expect(bodies[1]).toEqual({
    mayOpen: true,
    mayReset: true,
    maySkip: false,
    mayCard: false,
    revision: 2,
  });
});

it('offers a deliberate retry after step-up and cannot replay after leaving Test mode', async () => {
  setMode('test');
  let writes = 0;
  await page((_url, init) => {
    if (init?.method !== 'PUT') return json(empty);
    writes++;
    return writes === 1
      ? problem(403, 'STEP_UP_REQUIRED', 'Sign in again.')
      : json({ ...empty, mayOpen: true, mayCard: false, revision: 1 });
  });
  await openAction('Sam K.', 'Desk permissions');
  const user = userEvent.setup();
  await user.click(await screen.findByRole('switch', { name: 'Open review' }));
  await user.click(screen.getByRole('button', { name: 'Save permissions' }));
  await waitFor(() => expect(stepUpState().retry?.label).toBe('Save permissions'));
  act(() => setMode('live'));
  act(() => setStepUpPhase('confirmed'));
  await act(() => runStepUpRetry());
  expect(writes).toBe(1);
});

it('retries the same revision and choices once after confirmed step-up', async () => {
  setMode('test');
  const writes: unknown[] = [];
  const { queryClient } = await page((_url, init) => {
    if (init?.method !== 'PUT') return json({ ...empty, revision: 4 });
    writes.push(JSON.parse(String(init.body)));
    return writes.length === 1
      ? problem(403, 'STEP_UP_REQUIRED', 'Sign in again.')
      : json({ ...(writes[1] as object), revision: 5 });
  });
  await openAction('Sam K.', 'Desk permissions');
  const user = userEvent.setup();
  await user.click(await screen.findByRole('switch', { name: 'Skip check' }));
  await user.click(screen.getByRole('button', { name: 'Save permissions' }));
  await waitFor(() => expect(stepUpState().retry?.label).toBe('Save permissions'));
  act(() => {
    queryClient.setQueryData(['session'], sessionFixture('admin', 'magic_link'));
  });
  act(() => {
    queryClient.setQueryData(['session'], sessionFixture('admin', 'oidc'));
  });
  act(() => setStepUpPhase('confirmed'));
  await act(() => runStepUpRetry());
  expect(writes).toEqual([
    { mayOpen: false, mayReset: false, maySkip: true, mayCard: false, revision: 4 },
    { mayOpen: false, mayReset: false, maySkip: true, mayCard: false, revision: 4 },
  ]);
});
