import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultNfcReaderSettings } from '@/shared/contracts/nfc-reader.ts';
import { resetModeForTests, setMode } from '@/web/lib/mode.ts';
import { json, stubFetch } from '@/web/lib/test-utils.tsx';
import { KioskWizard } from './kiosk-wizard.tsx';
import { SessionDetail } from './session-detail.tsx';
import { managedSession } from './test-fixtures.ts';
import { renderRouted } from './test-router.tsx';

// The real plan gate: only the entitlements read is stubbed.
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
const presets = ids.map((id) => ({
  id,
  label: id,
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
const ORG = '01890000-0000-7000-8000-000000000001';
const session = { ...managedSession, orgId: ORG };
const noKiosk = () =>
  json({
    orgId: ORG,
    preset: null,
    label: null,
    items: [{ key: 'scanning.selfCheckIn', value: 0, source: 'preset' }],
    usage: {},
  });
const stubs = () =>
  stubFetch({
    [`/api/v1/orgs/${ORG}/entitlements`]: noKiosk,
    '/api/v1/kiosk-presets': () => json({ items: presets }),
    '/api/v1/scan-agreements': () => json({ items: [], nextCursor: null }),
  });

afterEach(() => {
  resetModeForTests();
  vi.unstubAllGlobals();
});

describe('KioskWizard plan gate', () => {
  it('shows the Included page in Live when the plan lacks self check-in', async () => {
    stubs();
    await renderRouted(<KioskWizard session={session} onClose={() => {}} deviceNames={[]} />);
    expect(await screen.findByText(/Included from/)).toBeInTheDocument();
  });

  it('waives the plan check in Test', async () => {
    setMode('test');
    stubs();
    await renderRouted(<KioskWizard session={session} onClose={() => {}} deviceNames={[]} />);
    const dialog = await screen.findByRole('dialog', { name: 'New kiosk' });
    expect(await within(dialog).findAllByRole('radio')).toHaveLength(10);
    expect(screen.queryByText(/Included from/)).toBeNull();
  });
});

describe('Add device without scanning:manage', () => {
  it('opens no dialog for a member who cannot manage', async () => {
    stubs();
    await renderRouted(
      <SessionDetail
        session={managedSession}
        deviceId={undefined}
        addDevice
        canManage={false}
        onDuplicate={() => {}}
      />,
    );
    expect(await screen.findByRole('heading', { name: managedSession.name })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens no pair sheet for a member who cannot manage', async () => {
    stubs();
    await renderRouted(
      <SessionDetail
        session={managedSession}
        deviceId={undefined}
        addDevice={false}
        pair
        canManage={false}
        onDuplicate={() => {}}
      />,
    );
    expect(await screen.findByRole('heading', { name: managedSession.name })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Pair devices' })).toBeNull();
  });

  it('opens the pair sheet with ?pair=1 for a member who can manage', async () => {
    stubs();
    await renderRouted(
      <SessionDetail
        session={managedSession}
        deviceId={undefined}
        addDevice={false}
        pair
        canManage
        onDuplicate={() => {}}
      />,
    );
    expect(await screen.findByRole('dialog', { name: 'Pair devices' })).toBeInTheDocument();
  });
});
