import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BELOW_MD } from '@/web/lib/media.ts';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, renderApp } from '@/web/lib/test-utils.tsx';
import { memoryStorage, northwind, otherHandlers, person } from './staff-test-fixtures.ts';

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  const matchMedia = window.matchMedia;
  vi.stubGlobal('matchMedia', (query: string) => ({
    ...matchMedia(query),
    matches: query === BELOW_MD || query.includes('prefers-reduced-motion: reduce'),
  }));
});
afterEach(() => {
  resetModeForTests();
  vi.unstubAllGlobals();
});

describe('Scanning staff at phone width', () => {
  it('stacks the list and keeps every row action in the overflow menu', async () => {
    await renderApp('/admin/scanning?tab=staff&orgId=o1', {
      session: 'admin',
      memberships: [northwind],
      selectedOrg: 'o1',
      handlers: {
        ...otherHandlers,
        '/api/v1/scan-staff': () => json({ items: [person({ pinLockedToday: true })] }),
      },
    });
    const user = userEvent.setup();
    const trigger = await screen.findByRole('button', { name: 'Actions for Sam K.' });
    const list = screen.getByRole('table', { name: 'Staff' });
    expect(within(list).queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
    await user.click(trigger);
    for (const action of ['Edit', 'Reset PIN', 'Unlock PIN', 'Disable'])
      expect(await screen.findByRole('menuitem', { name: action })).toBeInTheDocument();
  });
});
