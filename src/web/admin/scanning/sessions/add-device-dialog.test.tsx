import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetModeForTests } from '@/web/lib/mode.ts';
import { json, problem, stubFetch } from '@/web/lib/test-utils.tsx';

const denied = new Set<string>();
let canManage = false;
vi.mock('../plan-gate.ts', () => ({
  APPROVALS_KEY: 'scanning.approvals',
  useEntitled: (_org: string, key: string) => !denied.has(key),
}));
vi.mock('@/web/lib/org-filter.tsx', async (orig) => ({
  ...(await orig<typeof import('@/web/lib/org-filter.tsx')>()),
  useOrgScope: () => ({
    membership: { capabilities: canManage ? ['billing:manage'] : [] },
  }),
}));

import { pairingFixture } from '../test-fixtures.ts';
import { AddDeviceDialog } from './add-device-dialog.tsx';
import { managedSession } from './test-fixtures.ts';
import { renderRouted } from './test-router.tsx';
import { reach } from './wizard-test-nav.ts';

const DEVICES = `/api/v1/scanning-sessions/${managedSession.id}/devices`;
let posts: Record<string, unknown>[] = [];
let patches: Record<string, unknown>[] = [];
let taken: string[] = [];
let patchFails = false;
let used = 1;

beforeEach(() => {
  posts = [];
  patches = [];
  taken = [];
  patchFails = false;
  used = 1;
});
afterEach(() => {
  denied.clear();
  canManage = false;
  resetModeForTests();
  vi.unstubAllGlobals();
});

const STAFF_ONLY = ['ownership', 'personalStaffId', 'signInCeiling', 'alerts', 'coverage'];

function stub(paired = false) {
  stubFetch({
    '/api/v1/scan-staff': () =>
      json({
        items: [{ id: 'st1', name: 'Ada', disabledAt: null }],
        nextCursor: null,
      }),
    '/api/v1/zones': () => json({ items: [], nextCursor: null }),
    '/api/v1/orgs/o1/plan': () =>
      json({
        orgId: 'o1',
        preset: 'admit-one',
        label: 'Admit One',
        limits: [{ key: 'scanning.devices', limit: 2, used }],
        meters: [],
        features: [],
        footer: 'full',
        rateTier: null,
        subscription: null,
      }),
    [DEVICES]: (_url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      posts.push(body);
      // The server refuses the staff fields on create.
      if (STAFF_ONLY.some((k) => k in body))
        return problem(422, 'STAFF_DEVICE_FIELDS_UNAVAILABLE', 'Set it after the device exists.');
      if (taken.includes(String(body.name)))
        return problem(409, 'SCANNER_NAME_TAKEN', 'That name is taken.');
      return json(
        { ...managedSession.devices[0], ...body, id: 'new-device', pairing: pairingFixture() },
        201,
      );
    },
    [`${DEVICES}/new-device`]: (_url, init) => {
      patches.push(JSON.parse(String(init?.body)));
      return patchFails
        ? problem(500, 'internal', 'Could not save.')
        : json({ ...managedSession.devices[0], id: 'new-device' });
    },
    '/api/v1/scanners/new-device/pairing': () =>
      paired
        ? json({ state: 'paired', device: { label: 'Safari on iPhone', at: Date.now() } })
        : json({ state: 'waiting', device: null }),
  });
}

async function open(props: Partial<React.ComponentProps<typeof AddDeviceDialog>> = {}) {
  await renderRouted(<AddDeviceDialog session={managedSession} onClose={() => {}} {...props} />);
  const user = userEvent.setup();
  const dialog = await screen.findByRole('dialog', { name: /Add device|Pair a scanner/ });
  return { user, dialog };
}
async function named(user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, name: string) {
  await user.click(within(dialog).getByRole('button', { name: 'Next' }));
  await user.type(within(dialog).getByRole('textbox', { name: /Device name/ }), name);
}

describe('Add device', () => {
  it('puts a taken typed name on the Device name field', async () => {
    stub();
    taken = ['Desk phone'];
    const { user, dialog } = await open();
    await named(user, dialog, 'Desk phone');
    await user.click(await reach(user, dialog, 'Create pairing code'));
    expect(await within(dialog).findByText('That name is taken.')).toBeInTheDocument();
    expect(await within(dialog).findByRole('textbox', { name: /Device name/ })).toBeInvalid();
  });

  it('retries a name it picked itself with the next free one', async () => {
    stub();
    taken = ['Front scanner', 'Front scanner 2'];
    const { user, dialog } = await open({
      setup: true,
      initial: { name: 'Front scanner' },
      deviceNames: [],
    });
    await user.click(await reach(user, dialog, 'Create pairing code'));
    expect(await screen.findByRole('dialog', { name: /^Pair / })).toBeInTheDocument();
    expect(posts.length).toBeGreaterThan(1);
    expect(taken).not.toContain(posts.at(-1)?.name);
  });

  it('finishes with non-default sign-in choices: create without them, then one PATCH', async () => {
    stub();
    const { user, dialog } = await open();
    await named(user, dialog, 'Door phone');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Door' }));
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('switch', { name: 'Alerts' }));
    await user.click(await reach(user, dialog, 'Create pairing code'));
    expect(await screen.findByRole('dialog', { name: 'Pair Door phone' })).toBeInTheDocument();
    expect(STAFF_ONLY.some((k) => k in (posts[0] ?? {}))).toBe(false);
    await vi.waitFor(() =>
      expect(patches[0]).toMatchObject({ signInCeiling: 'door', alerts: 'off' }),
    );
  });

  it('keeps the code and says so when the sign-in settings do not save', async () => {
    stub(true);
    patchFails = true;
    const { user, dialog } = await open();
    await named(user, dialog, 'Door phone');
    await user.click(within(dialog).getByRole('button', { name: 'Next' }));
    await user.click(within(dialog).getByRole('radio', { name: 'Door' }));
    await user.click(await reach(user, dialog, 'Create pairing code'));
    expect(await screen.findByText('Sign-in not saved')).toBeInTheDocument();
  });

  it('swaps the code for "{name} is paired" once a device takes it', async () => {
    stub(true);
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole('radio', { name: /^Customer screen/ }));
    await named(user, dialog, 'Lobby');
    await user.click(await reach(user, dialog, 'Create pairing code'));
    expect(
      await screen.findByRole('heading', { name: 'Lobby is paired' }, { timeout: 4000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('Safari on iPhone', { exact: false })).toBeInTheDocument();
  });

  it('shows a gated kind with its plan and holds it back', async () => {
    stub();
    denied.add('scanning.desk');
    const { dialog } = await open();
    expect(within(dialog).getByRole('radio', { name: /^Console/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(within(dialog).getAllByText(/Included from/).length).toBeGreaterThan(0);
  });

  it('names the org plan and offers Upgrade only to who manages billing when the limit is used up', async () => {
    used = 2;
    canManage = false;
    stub();
    const first = await open();
    expect(await within(first.dialog).findByText(/Admit One/)).toBeInTheDocument();
    expect(within(first.dialog).queryByRole('link', { name: /Upgrade/ })).toBeNull();
    expect(within(first.dialog).getByRole('button', { name: 'Next' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('offers Upgrade when the limit is used up and billing is theirs', async () => {
    used = 2;
    canManage = true;
    stub();
    const { dialog } = await open();
    expect(await within(dialog).findByRole('link', { name: /Upgrade/ })).toBeInTheDocument();
  });
});
