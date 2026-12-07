import { beforeAll, describe, expect, it } from 'vitest';
import {
  fixtures,
  makeOrg,
  makeScanEvent,
  makeScanner,
  makeScanStaff,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { grantScanMembership } from './test-kit.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

// Org sign-on (R2a4b): a session scoped to org A that names a resource of org B gets a 404 and
// the row stays as it was.
const s = scanningSessionsFixture();
let orgA: string;
let orgB: string;
let headers: Record<string, string>;
const ids: Record<string, string> = {};

const snap = async (table: string, id: string) =>
  JSON.stringify(await all(s.kit.env.DB, `SELECT * FROM ${table} WHERE id = ?`, [id]));

async function sign(org: string, userId: string) {
  const now = s.kit.clock.now();
  const inv = crypto.randomUUID();
  await run(
    s.kit.env.DB,
    `INSERT INTO org_invitations (id, org_id, email, roles, token_hash, created_at, expires_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [inv, org, `${inv}@x.test`, '["org_admin"]', inv, now, now + 3_600_000, now],
  );
  await run(
    s.kit.env.DB,
    'INSERT INTO org_memberships (id, org_id, user_id, invitation_id, roles, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [crypto.randomUUID(), org, userId, inv, '["org_admin"]', now],
  );
}

beforeAll(async () => {
  await s.setup();
  const f = fixtures(s.kit.env, s.kit.clock);
  orgA = s.kit.org.id;
  orgB = (await makeOrg(f)).id;
  await grantScanMembership(f, orgB, 'admin-1');
  const user = await makeUser(f);
  await sign(orgA, user.id);
  await sign(orgB, user.id);
  headers = s.fake.orgSso({ scopeOrg: orgA, userId: user.id });
  ids.scanner = (await makeScanner(f, { orgId: orgB })).id;
  ids.staff = (await makeScanStaff(f, { orgId: orgB })).id;
  ids.event = (await makeScanEvent(f, { orgId: orgB })).id;
  const created = await s.call('POST', '/scanning-sessions', {
    orgId: orgB,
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
const base = { scanner: '/scanners', event: '/scan/events', staff: '/scan/staff', session: '/scanning-sessions' };

describe('scan console routes, org B resource from an org A session', () => {
  it.each(rows)('%s %s%s is a 404 and leaves the row', async (method, kind, rest, tbl, body) => {
    const key = ids[kind] ?? '';
    const path = `${base[kind as keyof typeof base]}/${key}${rest}`;
    const before = await snap(tbl, key);
    const response = await s.call(method, path, body, headers);
    expect(response.status).toBe(404);
    expect(await snap(tbl, key)).toBe(before);
  });

  it('org A resource succeeds', async () => {
    const mine = await s.parent('A session');
    const response = await s.call('PATCH', `/scanning-sessions/${mine.id}`, { name: 'Renamed' }, headers);
    expect(response.status).toBe(200);
  });
});
