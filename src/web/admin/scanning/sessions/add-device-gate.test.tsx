import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';

let entitled = false;
vi.mock('../plan-gate.ts', () => ({
  APPROVALS_KEY: 'scanning.approvals',
  useEntitled: () => entitled,
}));

import { AddDeviceDialog } from './add-device-dialog.tsx';
import { managedSession } from './test-fixtures.ts';
import { renderRouted } from './test-router.tsx';

afterEach(() => {
  entitled = false;
  resetModeForTests();
  vi.unstubAllGlobals();
});

async function openSignIn() {
  stubFetch({
    '/api/v1/scan-staff': () => json({ items: [], nextCursor: null }),
    '/api/v1/zones': () => json({ items: [], nextCursor: null }),
  });
  await renderRouted(<AddDeviceDialog session={managedSession} onClose={() => {}} />);
  const user = userEvent.setup();
  const dialog = await screen.findByRole('dialog', { name: 'Add device' });
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  await user.type(within(dialog).getByRole('textbox', { name: /Device name/ }), 'Desk phone');
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  return { user, dialog };
}

describe('Add device plan gate', () => {
  it('shows Personal as not included and leaves Next alone', async () => {
    const { dialog } = await openSignIn();
    const personal = within(dialog).getByRole('radio', { name: /Personal/ });
    expect(personal).toHaveAttribute('aria-disabled', 'true');
    expect(within(dialog).getByText(/Included from/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Next' })).not.toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });
  it('lets an entitled org pick Personal', async () => {
    entitled = true;
    const { user, dialog } = await openSignIn();
    await user.click(within(dialog).getByRole('radio', { name: /Personal/ }));
    expect(within(dialog).queryByText(/Included from/)).toBeNull();
    expect(within(dialog).getByRole('combobox', { name: /Person/ })).toBeInTheDocument();
  });
});
