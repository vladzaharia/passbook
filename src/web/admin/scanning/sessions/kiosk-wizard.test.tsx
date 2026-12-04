import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultNfcReaderSettings } from '@/shared/contracts/nfc-reader.ts';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';

let entitled: Record<string, boolean> = {};
vi.mock('../plan-gate.ts', () => ({
  APPROVALS_KEY: 'scanning.approvals',
  useEntitled: (_org: string, key: string) => entitled[key] ?? true,
}));

import { KioskWizard } from './kiosk-wizard.tsx';
import { managedSession } from './test-fixtures.ts';
import { renderRouted } from './test-router.tsx';

const ids = [
  'gym_front_door',
  'office_lobby',
  'event_entry',
  'museum',
  'coworking',
  'clinic',
  'club',
  'campus',
  'box_office',
] as const;
const presets = ids.map((id, i) => ({
  id,
  label: `Preset ${i + 1}`,
  settings: {
    entries: { pass: true, findMe: false, code: false, walkIn: false, leaving: false },
    findMeKinds: [],
    direction: 'in',
    hours: null,
    staffedHours: null,
    idle: { warnS: 20, resetS: 45 },
    help: { unstaffedText: 'Ask at the desk.' },
    walkIn: null,
    kioskExitRole: 'desk',
    kioskOverrideRole: 'door',
    network: { cidrs: [] },
    signatureRetentionDays: null,
    nfcReader: defaultNfcReaderSettings('kiosk'),
  },
}));

afterEach(() => {
  entitled = {};
  resetModeForTests();
  vi.unstubAllGlobals();
});

function open(handlers: Record<string, () => Response> = {}) {
  stubFetch({
    '/api/v1/kiosk-presets': () => json({ items: presets }),
    '/api/v1/scan-agreements': () => json({ items: [], nextCursor: null }),
    '/api/v1/templates/eligible': () => json({ items: [], nextCursor: null }),
    ...handlers,
  });
  return renderRouted(<KioskWizard session={managedSession} onClose={() => {}} deviceNames={[]} />);
}

describe('KioskWizard', () => {
  it('offers all nine presets plus Start blank and holds Next until one is chosen', async () => {
    await open();
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New kiosk' });
    expect(await within(dialog).findAllByRole('radio')).toHaveLength(10);
    expect(within(dialog).getByRole('button', { name: 'Next' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await user.click(within(dialog).getByRole('radio', { name: /Preset 1/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    expect(within(dialog).getByRole('textbox', { name: /Name/ })).toHaveValue(
      'Membership desk kiosk',
    );
  });

  it('walks to review and creates the kiosk with the preset settings', async () => {
    let body: unknown;
    await open({
      '/api/v1/scanning-sessions/session-1/devices': (() =>
        json({ id: 'k1', name: 'Membership desk kiosk', pairing: null })) as never,
    });
    vi.stubGlobal(
      'fetch',
      ((orig) => async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input).endsWith('/devices') && init?.method === 'POST')
          body = JSON.parse(String(init.body));
        return orig(input, init);
      })(globalThis.fetch),
    );
    const user = userEvent.setup();
    const dialog = await screen.findByRole('dialog', { name: 'New kiosk' });
    await user.click(await within(dialog).findByRole('radio', { name: /Preset 2/ }));
    const next = () => user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await next(); // door
    await next(); // check-in
    await next(); // screen (walk-in skipped)
    await next(); // staff
    await next(); // review
    expect(within(dialog).getByRole('heading', { name: 'Check and create' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Create pairing code' }));
    await waitFor(() =>
      expect(body).toMatchObject({
        deviceRole: 'kiosk',
        name: 'Membership desk kiosk',
        kiosk: { presetId: 'office_lobby', walkIn: null, hours: null },
      }),
    );
  });

  it('shows the Included page when the plan has no self check-in', async () => {
    entitled['scanning.selfCheckIn'] = false;
    await open();
    const dialog = await screen.findByRole('dialog', { name: /Not included|New kiosk/ });
    expect(await within(dialog).findByText(/Included from/)).toBeInTheDocument();
  });
});
