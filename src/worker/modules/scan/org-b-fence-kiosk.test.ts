import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { KIOSK_PRESETS } from '../kiosk/presets.ts';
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
}

beforeAll(async () => {
  await fence.setup();
  await seed(st.orgB, ids);
  await seed(st.orgA, mine);
}, 60_000);

// method, path after the device id, body
const rows: [string, string, unknown?][] = [
  ['PATCH', '', { name: 'x' }],
  ['POST', '/type', { type: 'scanner', revision: 1 }],
  ['PUT', '/network', { cidrs: [] }],
  ['POST', '/nfc-reader/forget'],
  ['POST', '/pause', {}],
  ['POST', '/resume', {}],
  ['POST', '/reload', {}],
  ['POST', '/clear-pin-lock', {}],
  ['GET', '/kiosk-status'],
];

describe('device and Lobby routes, org B session from an org A session', () => {
  it.each(rows)('%s device%s is a 404 and leaves the device', async (method, rest, body) => {
    const path = `/scanning-sessions/${ids.session}/devices/${ids.device}${rest}`;
    await fence.expectFenced(method, path, 'scanners', ids.device ?? '', body);
  });

  it('adding a device to the org B session is a 404', async () => {
    await fence.expectFenced(
      'POST',
      `/scanning-sessions/${ids.session}/devices`,
      'scanning_sessions',
      ids.session ?? '',
      kioskBody('Other'),
    );
  });

  it('org A kiosk controls succeed', async () => {
    const base = `/scanning-sessions/${mine.session}/devices/${mine.device}`;
    for (const [method, rest, body] of [
      ['POST', '/pause', {}],
      ['POST', '/resume', {}],
      ['GET', '/kiosk-status', undefined],
    ] as const) {
      const response = await s.call(method, base + rest, body, st.headers);
      expect(response.status, `${method} ${rest} ${await response.clone().text()}`).toBe(200);
    }
  });
});
