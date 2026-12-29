import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it } from 'vitest';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { scannerFixture } from '../test-fixtures.ts';

afterEach(() => resetModeForTests());
const none = () => json({ items: [], nextCursor: null });
const tags = {
  assign: 'manager' as const,
  assignAll: 'never' as const,
  types: ['standard'],
  chooseSeconds: 10 as const,
  offlineRecordMaxAge: 30 as const,
  confirmBasic: 'manager' as const,
};

async function open(mode: 'live' | 'test', manage = true) {
  setMode(mode);
  let patch: Record<string, unknown> | undefined;
  await renderApp('/admin/scanning/scanners/s1', {
    session: 'admin',
    selectedOrg: 'o1',
    memberships: [
      membershipFixture('o1', {
        capabilities: manage
          ? ['org:read', 'scanning:read', 'scanning:manage']
          : ['org:read', 'scanning:read'],
      }),
    ],
    handlers: {
      '/api/v1/scan-events': none,
      '/api/v1/templates': none,
      '/api/v1/templates/eligible': none,
      '/api/v1/scan-setups/s1': (_url, init) => {
        if (init?.method === 'PATCH') {
          patch = JSON.parse(String(init.body));
          return new Response(null, { status: 204 });
        }
        return json(scannerFixture({ mode, settings: { ...scannerFixture().settings, tags } }));
      },
    },
  });
  return () => patch;
}

it('saves Test scanner confirmation with its other tag rules', async () => {
  const patch = await open('test');
  const user = userEvent.setup();
  await user.click(await screen.findByRole('combobox', { name: 'Basic confirmation' }));
  await user.click(screen.getByRole('option', { name: 'None' }));
  await user.click(screen.getByRole('button', { name: /Save/ }));
  await waitFor(() =>
    expect(patch()).toMatchObject({ settings: { tags: { ...tags, confirmBasic: 'none' } } }),
  );
});

it('keeps the Test control read-only without management rights', async () => {
  await open('test', false);
  expect(await screen.findByRole('combobox', { name: 'Basic confirmation' })).toBeDisabled();
});

it('does not show the control on Live scanners', async () => {
  await open('live');
  await screen.findByRole('heading', { name: 'Front door', level: 1 });
  expect(screen.queryByRole('combobox', { name: 'Basic confirmation' })).toBeNull();
});
