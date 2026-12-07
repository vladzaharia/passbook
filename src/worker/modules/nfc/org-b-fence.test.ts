import { beforeAll, expect } from 'vitest';
import { makePass } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { fenceTable } from '../scan/org-b-fence-table-test-fixtures.ts';
import { orgBFenceKit } from '../scan/org-b-fence-test-fixtures.ts';
import { nfcRows } from './org-b-fence-nfc-rows-test-fixtures.ts';

// Org sign-on (R2a4b): NFC tags, bindings, types and keysets of org B, named from an org A
// session, are a 404 and the row stays as it was.
const fence = orgBFenceKit();
const { s, st } = fence;
const ids: Record<string, string> = {};
const mine: Record<string, string> = {};

async function seed(
  f: Awaited<ReturnType<typeof fence.setup>>,
  org: string,
  out: Record<string, string>,
) {
  const db = s.kit.env.DB;
  const now = s.kit.clock.now();
  const id = () => crypto.randomUUID();
  await run(
    db,
    "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'nfc.tags', ?, 1)",
    [`org:${org}`, JSON.stringify({ enabled: true })],
  );
  const pass = await makePass(f, { orgId: org, template: s.kit.template });
  out.pass = pass.id;
  out.version = '1';
  out.type = id();
  await run(
    db,
    `INSERT INTO nfc_tag_types (id, org_id, name, system, use, created_at, created_by, updated_at)
     VALUES (?, ?, 'Door', 'uid', 'staff', ?, 'x', ?)`,
    [out.type, org, now, now],
  );
  out.tag = id();
  const ref = id().replaceAll('-', '').repeat(2);
  await run(
    db,
    `INSERT INTO nfc_tags (id, org_id, mode, tag_ref, system, hint, created_at)
     VALUES (?, ?, 'live', ?, 'uid', ?, ?)`,
    [out.tag, org, ref, ref.slice(0, 4).toUpperCase(), now],
  );
  out.binding = id();
  await run(
    db,
    `INSERT INTO tag_bindings (id, tag_id, scope, pass_id, source, bound_at, bound_by_type, bound_by, holder_generation)
     VALUES (?, ?, 'pass', ?, 'admin', ?, 'user', 'x', 0)`,
    [out.binding, out.tag, pass.id, now],
  );
  for (const key of ['keyset', 'keyset2']) {
    const made = await s.call('POST', `/nfc/keysets?orgId=${org}`, { name: key, generate: true });
    expect(made.status, await made.clone().text()).toBe(201);
    out[key] = ((await made.json()) as { id: string }).id;
  }
}

beforeAll(async () => {
  const f = await fence.setup();
  await seed(f, st.orgB, ids);
  await seed(f, st.orgA, mine);
}, 60_000);

fenceTable(fence, 'nfc routes', nfcRows, ids, mine);
