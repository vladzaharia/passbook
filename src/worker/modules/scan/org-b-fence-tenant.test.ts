import { beforeAll, describe, expect, it } from 'vitest';
import { makePass } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { orgBFenceKit } from './org-b-fence-test-fixtures.ts';

// Org sign-on (R2a4b): zones, agreements and hosts of org B, named from an org A session, are a
// 404 and the row stays as it was.
const fence = orgBFenceKit();
const { s, st } = fence;
const ids: Record<string, string> = {};
const mine: Record<string, string> = {};

async function seed(org: string, out: Record<string, string>) {
  const db = s.kit.env.DB;
  const now = s.kit.clock.now();
  const id = () => crypto.randomUUID();
  out.zone = id();
  await run(
    db,
    `INSERT INTO scan_zones (id, org_id, key, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [out.zone, org, `z-${out.zone.slice(0, 8)}`, `Zone ${out.zone.slice(0, 6)}`, now, now],
  );
  out.agreement = id();
  await run(
    db,
    `INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at)
     VALUES (?, ?, 'live', 'waiver', 'Waiver', ?, ?)`,
    [out.agreement, org, now, now],
  );
  out.version = id();
  await run(
    db,
    `INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at)
     VALUES (?, ?, ?, 'live', 1, 'Waiver', 'Words', ?)`,
    [out.version, out.agreement, org, now],
  );
  out.host = id();
  await run(
    db,
    `INSERT INTO scan_hosts (id, org_id, mode, display_name, email, created_at) VALUES (?, ?, 'live', 'Host', ?, ?)`,
    [out.host, org, `${out.host}@x.test`, now],
  );
}

beforeAll(async () => {
  const f = await fence.setup();
  await seed(st.orgB, ids);
  await seed(st.orgA, mine);
  ids.pass = (await makePass(f, { orgId: st.orgB, template: s.kit.template })).id;
}, 60_000);

type Row = [string, string, string, string, unknown?];
// method, kind of resource, path after its id, table, body
const rows: Row[] = [
  ['PATCH', 'zone', '', 'scan_zones', { name: 'x' }],
  ['POST', 'zone', '/archive', 'scan_zones', {}],
  ['POST', 'zone', '/restore', 'scan_zones', {}],
  ['POST', 'pass', '/reset', 'passes', {}],
  ['PATCH', 'agreement', '', 'scan_agreements', { title: 'x' }],
  ['POST', 'agreement', '/versions', 'scan_agreement_versions', { title: 'x', body: 'y' }],
  ['PATCH', 'agreement', '/versions/1', 'scan_agreement_versions', { title: 'x', body: 'y' }],
  ['POST', 'agreement', '/versions/1/publish', 'scan_agreement_versions', {}],
  ['PATCH', 'host', '', 'scan_hosts', { active: false }],
];
const base: Record<string, string> = {
  zone: '/scan-zones',
  pass: '/scan-zones/visits',
  agreement: '/scan-agreements',
  host: '/scan-hosts',
};
const watched: Record<string, string> = {
  scan_agreement_versions: 'version',
  passes: 'pass',
};

describe('zones, agreements and hosts, org B resource from an org A session', () => {
  it.each(rows)('%s %s%s is a 404 and leaves the row', async (method, kind, rest, tbl, body) => {
    const key = ids[kind] ?? '';
    const row = ids[watched[tbl] ?? kind] ?? '';
    await fence.expectFenced(method, `${base[kind]}/${key}${rest}`, tbl, row, body);
  });

  it('the pass agreements read of org B is a 404', async () => {
    const response = await s.call('GET', `/passes/${ids.pass}/agreements`, undefined, st.headers);
    expect(response.status).toBe(404);
  });

  it('org A resources succeed', async () => {
    const zone = await s.call('PATCH', `/scan-zones/${mine.zone}`, { name: 'Renamed' }, st.headers);
    expect(zone.status, await zone.clone().text()).toBe(200);
    const agreement = await s.call(
      'PATCH',
      `/scan-agreements/${mine.agreement}`,
      { title: 'New' },
      st.headers,
    );
    expect(agreement.status, await agreement.clone().text()).toBe(200);
    const host = await s.call('PATCH', `/scan-hosts/${mine.host}`, { active: false }, st.headers);
    expect(host.status, await host.clone().text()).toBe(200);
  });
});
