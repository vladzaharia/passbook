import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, renderApp } from '@/web/lib/test-utils.tsx';
import {
  memoryStorage,
  northwind,
  openAction,
  otherHandlers,
  person,
} from './staff-test-fixtures.ts';

beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
afterEach(() => {
  resetModeForTests();
  vi.unstubAllGlobals();
});

async function open(role: 'door' | 'manager', onSave: (body: unknown) => void) {
  let current = person({ role });
  await renderApp('/admin/scanning?tab=staff&orgId=o1', {
    session: 'admin',
    memberships: [northwind],
    selectedOrg: 'o1',
    handlers: {
      ...otherHandlers,
      '/api/v1/scan-staff': () => json({ items: [current] }),
      '/api/v1/scan-staff/staff-1': (_url, init) => {
        const body = JSON.parse(String(init?.body));
        onSave(body);
        current = { ...current, ...body };
        return json(current);
      },
    },
  });
  await openAction('Sam K.', 'Edit');
  return screen.getByRole('dialog', { name: 'Edit Sam K.' });
}

describe('staff Look up switch', () => {
  it('sends identify when switched on', async () => {
    const saved: unknown[] = [];
    const form = await open('door', (body) => saved.push(body));
    const user = userEvent.setup();
    await user.click(within(form).getByRole('switch', { name: 'Look up' }));
    await user.click(within(form).getByRole('button', { name: 'Save changes' }));
    await vi.waitFor(() => expect(saved).toEqual([expect.objectContaining({ identify: true })]));
  });

  it('is absent for a manager', async () => {
    const form = await open('manager', () => {});
    expect(within(form).queryByRole('switch', { name: 'Look up' })).toBeNull();
  });
});
