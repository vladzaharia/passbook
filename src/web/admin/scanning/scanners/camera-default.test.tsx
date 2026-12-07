import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, renderApp } from '@/web/lib/test-utils.tsx';
import { scannerFixture as s } from '../test-fixtures.ts';
import { draftOf, EMPTY_DRAFT, settingsOf } from './scanner-draft.ts';

const none = () => json({ items: [], nextCursor: null });

afterEach(() => resetModeForTests());

describe('Camera default', () => {
  it('reads absent as on and writes the choice back', () => {
    expect(draftOf(s()).camera).toBe('on');
    expect(draftOf(s({ settings: { ...s().settings, camera: 'off' } })).camera).toBe('off');
    expect(settingsOf({ ...EMPTY_DRAFT, camera: 'off' }).camera).toBe('off');
  });

  it('shows the control on the scanner page with the saved value', async () => {
    await renderApp('/admin/scanning/scanners/s1', {
      session: 'admin',
      memberships: [membershipFixture('o1', {})],
      selectedOrg: 'o1',
      handlers: {
        '/api/v1/scan-events': none,
        '/api/v1/templates': none,
        '/api/v1/templates/eligible': none,
        '/api/v1/scan-setups/s1': () => json(s({ settings: { ...s().settings, camera: 'off' } })),
      },
    });
    const group = await screen.findByRole('radiogroup', { name: 'Camera starts' });
    expect(group).toBeInTheDocument();
    expect(within(group).getByRole('radio', { name: 'Off' })).toBeChecked();
    await userEvent.click(within(group).getByRole('radio', { name: 'On' }));
    expect(within(group).getByRole('radio', { name: 'On' })).toBeChecked();
    expect(within(group).getByRole('radio', { name: 'Off' })).not.toBeChecked();
  });
});
