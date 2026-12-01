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
  it('holds Next while the gate shows and releases it on Back', async () => {
    const { user, dialog } = await openSignIn();
    await user.click(within(dialog).getByRole('combobox', { name: 'Owner' }));
    await user.click(await screen.findByRole('option', { name: /Personal/ }));
    expect(await within(dialog).findByText(/Included from/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Next' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByText(/Included from/)).toBeInTheDocument();
    const backs = within(dialog).getAllByRole('button', { name: 'Back' });
    await user.click(backs[backs.length - 1] as HTMLElement);
    expect(within(dialog).queryByText(/Included from/)).toBeNull();
  });
  it('shows no gate for an entitled org', async () => {
    entitled = true;
    const { user, dialog } = await openSignIn();
    await user.click(within(dialog).getByRole('combobox', { name: 'Owner' }));
    await user.click(await screen.findByRole('option', { name: /Personal/ }));
    expect(within(dialog).queryByText(/Included from/)).toBeNull();
  });
});
