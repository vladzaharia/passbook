import { beforeAll } from 'vitest';
import { makePass } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { fenceTable } from './org-b-fence-table-test-fixtures.ts';
import { tenantRows } from './org-b-fence-tenant-rows-test-fixtures.ts';
import { orgBFenceKit } from './org-b-fence-test-fixtures.ts';

// Org sign-on (R2a4b): zones, agreements and hosts of org B, named from an org A session, are a
// 404 and the row stays as it was.
const fence = orgBFenceKit();
const { s, st } = fence;
const ids: Record<string, string> = {};
const mine: Record<string, string> = {};
const VERSION = 3;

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
  out.vno = String(VERSION);
  out.version = id();
  await run(
    db,
    `INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at)
     VALUES (?, ?, ?, 'live', ?, 'Waiver', 'Words', ?)`,
    [out.version, out.agreement, org, VERSION, now],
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
  mine.pass = (await makePass(f, { orgId: st.orgA, template: s.kit.template })).id;
}, 60_000);

fenceTable(fence, 'zones, agreements and hosts', tenantRows, ids, mine);
