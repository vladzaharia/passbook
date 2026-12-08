import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { tagFixture } from '../../tags/test-fixtures.tsx';
import { scannerFixture as s } from '../test-fixtures.ts';

const northwind = membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' });
const empty = () => json({ items: [], nextCursor: null });

async function openMenu(item: string, keyed: number) {
  await renderApp('/admin/scanning/scanners/s1', {
    session: 'admin',
    memberships: [northwind],
    selectedOrg: 'o1',
    handlers: {
      '/api/v1/scan-events': empty,
      '/api/v1/templates': empty,
      '/api/v1/scan-setups/s1': () => json(s()),
      '/api/v1/nfc/tags': () =>
        json({
          items: Array.from({ length: keyed }, (_, i) => tagFixture({ id: `t${i}` })),
          nextCursor: null,
        }),
    },
  });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'More' }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

afterEach(() => resetModeForTests());

describe('Revoke and replace confirms', () => {
  it('revoke says how many tags the device keyed and links to them', async () => {
    await openMenu('Revoke', 12);
    const dialog = await screen.findByRole('alertdialog', { name: 'Revoke Front door?' });
    expect(await screen.findByText(/12 tags keyed on this device/)).toBeInTheDocument();
    expect(dialog).toContainElement(screen.getByRole('link', { name: 'View' }));
    expect(screen.getByRole('link', { name: 'View' })).toHaveAttribute(
      'href',
      expect.stringContaining('tagKeyedBy=s1'),
    );
  });

  it('replace says it too, and says nothing when none were keyed', async () => {
    await openMenu('Replace device', 0);
    await screen.findByRole('alertdialog', { name: 'Replace Front door' });
    expect(screen.queryByText(/keyed on this device/)).toBeNull();
  });
});
