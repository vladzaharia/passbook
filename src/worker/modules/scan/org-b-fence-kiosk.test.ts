import { beforeAll, expect } from 'vitest';
import { run } from '../../platform/db.ts';
import { KIOSK_PRESETS } from '../kiosk/presets.ts';
import { kioskRows } from './org-b-fence-kiosk-rows-test-fixtures.ts';
import { fenceTable } from './org-b-fence-table-test-fixtures.ts';
import { orgBFenceKit } from './org-b-fence-test-fixtures.ts';

// Org sign-on (R2a4b): device sub-routes and the Lobby controls of a session of org B, named from
// an org A session, are a 404 and the device row stays as it was.
const fence = orgBFenceKit();
const { s, st } = fence;
const preset = KIOSK_PRESETS[0];
const ids: Record<string, string> = {};
const mine: Record<string, string> = {};

const kioskBody = (name: string) => ({
  deviceRole: 'kiosk',
  name,
  kiosk: { ...preset?.settings, walkIn: null, presetId: preset?.id },
});

async function seed(org: string, out: Record<string, string>) {
  await run(s.kit.env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [
    'business',
    org,
  ]);
  const created = await s.call('POST', '/scanning-sessions', {
    orgId: org,
    name: `S ${org.slice(0, 6)}`,
    timeZone: 'UTC',
  });
  expect(created.status, await created.clone().text()).toBe(201);
  out.session = ((await created.json()) as { id: string }).id;
  const kiosk = await s.call(
    'POST',
    `/scanning-sessions/${out.session}/devices`,
    kioskBody('Door'),
  );
  expect(kiosk.status, await kiosk.clone().text()).toBe(201);
  out.device = ((await kiosk.json()) as { id: string }).id;
  const screen = await s.call('POST', `/scanning-sessions/${out.session}/devices`, {
    deviceRole: 'customer',
    name: 'Screen',
  });
  expect(screen.status, await screen.clone().text()).toBe(201);
  out.screen = ((await screen.json()) as { id: string }).id;
}

beforeAll(async () => {
  await fence.setup();
  await seed(st.orgB, ids);
  await seed(st.orgA, mine);
}, 60_000);

fenceTable(fence, 'device and Lobby routes', kioskRows, ids, mine);
