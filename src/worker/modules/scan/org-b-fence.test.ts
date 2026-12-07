import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanEvent, makeScanner, makeScanStaff } from '../../../../test/helpers/index.ts';
import { orgBFenceKit } from './org-b-fence-test-fixtures.ts';

// Org sign-on (R2a4b): a session scoped to org A that names a resource of org B gets a 404 and
// the row stays as it was.
const fence = orgBFenceKit();
const { s, st } = fence;
const ids: Record<string, string> = {};

beforeAll(async () => {
  const f = await fence.setup();
  ids.scanner = (await makeScanner(f, { orgId: st.orgB })).id;
  ids.staff = (await makeScanStaff(f, { orgId: st.orgB })).id;
  ids.event = (await makeScanEvent(f, { orgId: st.orgB })).id;
  const created = await s.call('POST', '/scanning-sessions', {
    orgId: st.orgB,
    name: 'B session',
    timeZone: 'UTC',
  });
  expect(created.status, await created.clone().text()).toBe(201);
  ids.session = ((await created.json()) as { id: string }).id;
}, 60_000);

type Row = [string, string, string, string, unknown?];
// method, kind of resource, path after its id, table, body
const rows: Row[] = [
  ['PATCH', 'scanner', '', 'scanners', { name: 'x' }],
  ['POST', 'scanner', '/revoke', 'scanners', {}],
  ['POST', 'scanner', '/mode', 'scanners', { mode: 'test' }],
  ['POST', 'scanner', '/pairing', 'scanners', {}],
  ['GET', 'scanner', '/pairing', 'scanners'],
  ['POST', 'scanner', '/token', 'scanners', {}],
  ['PATCH', 'event', '', 'scan_events', { name: 'x' }],
  ['POST', 'event', '/archive', 'scan_events', {}],
  ['POST', 'event', '/scanners', 'scan_events', { scannerIds: [] }],
  ['PATCH', 'staff', '', 'scan_staff', { name: 'x' }],
  ['POST', 'staff', '/reset-pin', 'scan_staff', {}],
  ['PATCH', 'session', '', 'scanning_sessions', { name: 'x' }],
  ['POST', 'session', '/hold', 'scanning_sessions', { action: 'close' }],
  ['POST', 'session', '/archive', 'scanning_sessions', {}],
  ['POST', 'session', '/restore', 'scanning_sessions', {}],
  ['POST', 'session', '/devices', 'scanning_sessions', { name: 'd', surface: 'phone' }],
];
const base = {
  scanner: '/scanners',
  event: '/scan/events',
  staff: '/scan/staff',
  session: '/scanning-sessions',
};

describe('scan console routes, org B resource from an org A session', () => {
  it.each(rows)('%s %s%s is a 404 and leaves the row', async (method, kind, rest, tbl, body) => {
    const key = ids[kind] ?? '';
    const path = `${base[kind as keyof typeof base]}/${key}${rest}`;
    await fence.expectFenced(method, path, tbl, key, body);
  });

  it('org A resource succeeds', async () => {
    const mine = await s.parent('A session');
    const response = await s.call(
      'PATCH',
      `/scanning-sessions/${mine.id}`,
      { name: 'Renamed' },
      st.headers,
    );
    expect(response.status).toBe(200);
  });
});
