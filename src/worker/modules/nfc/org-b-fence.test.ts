import { beforeAll, describe, expect, it } from 'vitest';
import { makePass } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { orgBFenceKit } from '../scan/org-b-fence-test-fixtures.ts';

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
    out[key] = id();
    await run(
      db,
      `INSERT INTO nfc_tag_keysets (id, org_id, mode, name, slug, diversify, created_at, created_by)
       VALUES (?, ?, 'live', ?, ?, 0, ?, 'x')`,
      [out[key], org, key, id().replaceAll('-', '').slice(0, 8), now],
    );
  }
}

beforeAll(async () => {
  const f = await fence.setup();
  await seed(f, st.orgB, ids);
  await seed(f, st.orgA, mine);
}, 60_000);

type Row = [string, string, string, string, number, unknown?];
// method, path under /nfc, table, kind of the row watched, status, body. Console-only routes are
// closed to an org sign-on altogether (403 ORG_SSO_SCOPE), whatever the resource.
const rows: Row[] = [
  ['PATCH', '/tags/{tag}', 'nfc_tags', 'tag', 403, { label: 'x' }],
  ['POST', '/tags/{tag}/retire', 'nfc_tags', 'tag', 403, {}],
  ['GET', '/tags/{tag}', 'nfc_tags', 'tag', 404],
  ['GET', '/tags/{tag}/history', 'nfc_tags', 'tag', 404],
  ['GET', '/passes/{pass}/tags', 'passes', 'pass', 404],
  ['POST', '/passes/{pass}/tags', 'passes', 'pass', 403, { tagId: '{tag}', binding: 'pass' }],
  [
    'POST',
    '/passes/{pass}/tags/assign',
    'passes',
    'pass',
    404,
    { tagId: '{tag}', binding: 'pass' },
  ],
  ['PATCH', '/bindings/{binding}', 'tag_bindings', 'binding', 403, { binding: 'pass' }],
  ['DELETE', '/bindings/{binding}', 'tag_bindings', 'binding', 404],
  ['PATCH', '/tag-types/{type}', 'nfc_tag_types', 'type', 404, { version: 1, name: 'x' }],
  ['POST', '/tag-types/{type}/archive', 'nfc_tag_types', 'type', 404, { version: 1 }],
  ['POST', '/keysets/{keyset}/rotate', 'nfc_tag_keysets', 'keyset', 404, { generate: true }],
  ['POST', '/keysets/{keyset}/keys/1/retire', 'nfc_tag_keysets', 'keyset', 404],
  ['POST', '/keysets/{keyset}/keys/1/revoke', 'nfc_tag_keysets', 'keyset', 404],
  [
    'POST',
    '/keysets/{keyset}/reenrol',
    'nfc_tag_keysets',
    'keyset',
    404,
    { toKeysetId: '{keyset2}' },
  ],
  [
    'POST',
    '/keysets/{keyset}/import',
    'nfc_tag_keysets',
    'keyset',
    404,
    { csv: 'x', dryRun: true },
  ],
  ['POST', '/keysets/{keyset}/disable', 'nfc_tag_keysets', 'keyset', 404],
];
const fill = (text: string, from: Record<string, string>) =>
  text.replace(/\{(\w+)\}/g, (_, k: string) => from[k] ?? '');

describe('nfc routes, org B resource from an org A session', () => {
  it.each(rows)(
    '%s %s is refused and leaves the row',
    async (method, path, table, kind, status, body) => {
      const payload = body && JSON.parse(fill(JSON.stringify(body), ids));
      await fence.expectFenced(
        method,
        `/nfc${fill(path, ids)}`,
        table,
        ids[kind] ?? '',
        payload,
        status,
      );
    },
  );

  it('org A resources succeed', async () => {
    const type = await s.call(
      'PATCH',
      `/nfc/tag-types/${mine.type}`,
      { version: 1, name: 'Renamed' },
      st.headers,
    );
    expect(type.status, await type.clone().text()).toBe(200);
  });
});
