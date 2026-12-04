import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SCAN_SETTINGS_INVALID } from '@/shared/copy/scan-setup.ts';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { scannerFixture as s } from '../test-fixtures.ts';

const none = () => json({ items: [], nextCursor: null });

afterEach(() => resetModeForTests());

async function open(over: Parameters<typeof s>[0], capabilities?: string[]) {
  await renderApp('/admin/scanning/scanners/s1', {
    session: 'admin',
    memberships: [membershipFixture('o1', capabilities ? ({ capabilities } as never) : {})],
    selectedOrg: 'o1',
    handlers: {
      '/api/v1/scan-events': none,
      '/api/v1/templates': none,
      '/api/v1/templates/eligible': none,
      '/api/v1/scan-setups/s1': () => json(s(over)),
    },
  });
  await screen.findByRole('heading', { name: 'Front door', level: 1 });
}

describe('Scanner page settings notice', () => {
  it('shows the notice when the saved settings could not be read', async () => {
    await open({ settingsInvalid: true });
    expect(await screen.findByText(SCAN_SETTINGS_INVALID)).toBeInTheDocument();
  });

  it('shows the notice to a viewer without scanning:manage', async () => {
    await open({ settingsInvalid: true }, ['scanning:read']);
    expect(await screen.findByText(SCAN_SETTINGS_INVALID)).toBeInTheDocument();
  });

  it('shows no notice otherwise', async () => {
    await open({});
    await screen.findByRole('heading', { name: 'Device' });
    expect(screen.queryByText(SCAN_SETTINGS_INVALID)).not.toBeInTheDocument();
  });
});
