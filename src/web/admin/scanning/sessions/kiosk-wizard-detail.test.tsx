import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultNfcReaderSettings } from '@/shared/contracts/nfc-reader.ts';
import type { KioskPreset } from '@/shared/contracts/scan-kiosk-admin.ts';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, membershipFixture, sessionFixture, stubFetch } from '@/web/lib/test-utils.tsx';

let entitled: Record<string, boolean> = {};
vi.mock('../plan-gate.ts', () => ({
  APPROVALS_KEY: 'scanning.approvals',
  useEntitled: (_org: string, key: string) => entitled[key] ?? true,
}));
vi.mock('../scanner-api.ts', async (original) => ({
  ...(await original<typeof import('../scanner-api.ts')>()),
  useScanEvents: () => ({ data: { items: [] } }),
  useEligibleTemplates: () => ({
    isError: false,
    data: {
      pages: [{ items: [{ templateId: 'tpl-1', name: 'Day pass', supportsCheckIn: true }] }],
    },
  }),
}));

import { KioskGated } from './kiosk-gated.tsx';
import { tileOf } from './kiosk-steps-a.tsx';
import { KioskWizard } from './kiosk-wizard.tsx';
import { managedSession } from './test-fixtures.ts';
import { renderRouted } from './test-router.tsx';

const settings = (over: Partial<KioskPreset['settings']>): KioskPreset['settings'] => ({
  entries: { pass: true, findMe: false, code: false, walkIn: false, leaving: false },
  findMeKinds: [],
  direction: 'in',
  hours: null,
  staffedHours: null,
  idle: { warnS: 20, resetS: 45 },
  sound: false,
  help: { unstaffedText: 'Ask at the desk.' },
  walkIn: null,
  kioskExitRole: 'desk',
  kioskOverrideRole: 'door',
  network: { cidrs: [] },
  signatureRetentionDays: null,
  nfcReader: defaultNfcReaderSettings('kiosk'),
  ...over,
});
const walk = {
  fields: [
    { key: 'firstName', required: true },
    { key: 'lastName', required: true },
  ],
  emailHost: true,
  handoff: 'qr',
} as KioskPreset['settings']['walkIn'];
const rich = settings({
  entries: { pass: true, findMe: true, code: true, walkIn: true, leaving: false },
  findMeKinds: ['email', 'name_phone'],
  direction: 'both',
  walkIn: walk,
});
const plain = settings({});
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
  settings: id === 'event_entry' ? rich : plain,
})) as KioskPreset[];

afterEach(() => {
  entitled = {};
  resetModeForTests();
  vi.unstubAllGlobals();
});

function open() {
  stubFetch({
    '/api/v1/kiosk-presets': () => json({ items: presets }),
    '/api/v1/scan-agreements': () => json({ items: [], nextCursor: null }),
  });
  return renderRouted(<KioskWizard session={managedSession} onClose={() => {}} deviceNames={[]} />);
}
const dialogOf = () => screen.findByRole('dialog', { name: 'New kiosk' });

describe('preset tiles', () => {
  it('list the ways in beyond the pass, then what Find me asks for', () => {
    const [gym, event] = [presets[0], presets[2]].map((p) => tileOf(p as KioskPreset));
    expect(gym).toMatchObject({ line: 'Pass only', finds: 'No find me' });
    expect(event?.line).toBe('Find me · Guest code · New here · In and out');
    expect(event?.finds).toBe('Asks for email or name and phone');
  });
});

describe('preset picker keyboard', () => {
  it('moves on when Enter is pressed on a tile', async () => {
    await open();
    const user = userEvent.setup();
    const dialog = await dialogOf();
    (await within(dialog).findByRole('radio', { name: /Preset 1/ })).focus();
    await user.keyboard('{Enter}');
    expect(await within(dialog).findByRole('textbox', { name: /Name/ })).toBeInTheDocument();
  });

  it('moves on when a tile is double-clicked', async () => {
    await open();
    const user = userEvent.setup();
    const dialog = await dialogOf();
    await user.dblClick(await within(dialog).findByRole('radio', { name: /Preset 1/ }));
    expect(await within(dialog).findByRole('textbox', { name: /Name/ })).toBeInTheDocument();
  });
});

describe('Find me', () => {
  it('keeps more than one kind and never drops the last', async () => {
    await open();
    const user = userEvent.setup();
    const dialog = await dialogOf();
    await user.click(await within(dialog).findByRole('radio', { name: /Preset 3/ }));
    const next = () => user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await next();
    await next();
    const kind = (name: RegExp) => within(dialog).getByRole('checkbox', { name });
    const on = () =>
      within(dialog)
        .getAllByRole('checkbox', { name: /Email|phone|Member/ })
        .filter((c) => c.getAttribute('aria-checked') === 'true').length;
    expect(on()).toBe(2);
    await user.click(kind(/Member/));
    expect(on()).toBe(3);
    await user.click(kind(/Member/));
    await user.click(kind(/Email/));
    expect(on()).toBe(1);
    await user.click(kind(/phone/));
    expect(on()).toBe(1);
  });
});

describe('review and rail', () => {
  it('names the screen row, the door hours and the agreements row, and the rail shows chosen values', async () => {
    await open();
    const user = userEvent.setup();
    const dialog = await dialogOf();
    await user.click(await within(dialog).findByRole('radio', { name: /Preset 3/ }));
    const next = () => user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await next(); // door
    await next(); // check-in
    await next(); // walk-in
    await user.click(within(dialog).getByRole('combobox', { name: /Pass for new guests/ }));
    await user.click(await screen.findByRole('option', { name: 'Day pass' }));
    await next(); // screen
    await next(); // staff
    await next(); // review
    expect(within(dialog).getByText('When unstaffed')).toBeInTheDocument();
    expect(within(dialog).getByText(/"Ask at the desk\." · Staffed/)).toBeInTheDocument();
    expect(within(dialog).queryByText(/^Session hours/)).toBeNull();
    expect(within(dialog).getByText('Agreements')).toBeInTheDocument();
    expect(within(dialog).getByText('Pass handoff')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Pass, Find me +2').length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText('Same hours · 45 s reset').length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText('Desk exits · Door overrides').length).toBeGreaterThan(0);
  });

  it('shows a skipped walk-in as Off', async () => {
    await open();
    const user = userEvent.setup();
    const dialog = await dialogOf();
    await user.click(await within(dialog).findByRole('radio', { name: /Preset 1/ }));
    expect(await within(dialog).findAllByText('Off')).not.toHaveLength(0);
  });
});

describe('plan gate', () => {
  async function gated(capabilities: string[]) {
    stubFetch({
      '/api/v1/session': () => json(sessionFixture('admin')),
      '/api/v1/orgs/memberships/me': () =>
        json({
          items: [membershipFixture(managedSession.orgId, { capabilities: capabilities as never })],
          nextCursor: null,
        }),
    });
    const root = createRootRoute();
    const route = createRoute({
      getParentRoute: () => root,
      path: '/admin/o/$orgId/scanning',
      component: () => <KioskGated feature="scanning.selfCheckIn" orgId={managedSession.orgId} />,
    });
    const router = createRouter({
      routeTree: root.addChildren([route]),
      history: createMemoryHistory({
        initialEntries: [`/admin/o/${managedSession.orgId}/scanning`],
      }),
    });
    await router.load();
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    await screen.findByText(/Included from/);
    // The grants load after the first paint; give them time to land.
    await new Promise((r) => setTimeout(r, 100));
  }

  it('offers Upgrade to who can manage billing', async () => {
    await gated(['billing:manage']);
    expect(await screen.findByText(/Upgrade to/)).toBeInTheDocument();
  });

  it('offers no Upgrade to who can only manage the org', async () => {
    await gated(['org:manage']);
    expect(screen.queryByText(/Upgrade to/)).toBeNull();
  });

  it('keeps every step reachable while the preset step is gated', async () => {
    entitled['scanning.selfCheckIn'] = false;
    await open();
    const dialog = await dialogOf();
    expect(await within(dialog).findByText(/Included from/)).toBeInTheDocument();
    for (const name of ['Door', 'Check-in', 'Screen', 'Staff'])
      expect(within(dialog).getAllByText(name).length).toBeGreaterThan(0);
  });
});
