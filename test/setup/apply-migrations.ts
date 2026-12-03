import { env } from 'cloudflare:workers';
import { afterEach, beforeEach } from 'vitest';
import { setWalletReleaseForTest } from '../../src/worker/modules/wallet-providers/provider-policy.ts';
import { applySchemaSnapshot } from './schema-snapshot.ts';

// Files share storage when the project runs with isolate: false, so start each from empty.
const wipe = async (db: D1Database) => {
  const [objects, edges] = await db.batch<{ type: string; name: string; parent?: string }>([
    db.prepare(
      "SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND type IN ('trigger','view','table')",
    ),
    db.prepare(
      'SELECT m.name AS name, f."table" AS parent FROM sqlite_master m, pragma_foreign_key_list(m.name) f WHERE m.type = \'table\'',
    ),
  ]);
  const found = objects?.results ?? [];
  if (found.length === 0) return;
  // A table is dropped before the tables it references, so its implicit delete finds every parent.
  const parents = new Map<string, string[]>();
  for (const e of edges?.results ?? [])
    parents.set(e.name, [...(parents.get(e.name) ?? []), e.parent as string]);
  const tables = found.filter((o) => o.type === 'table').map((o) => o.name);
  const dropped = new Set<string>();
  const order: string[] = [];
  const visit = (name: string, seen: Set<string>) => {
    if (dropped.has(name) || seen.has(name)) return;
    seen.add(name);
    for (const [child, ps] of parents)
      if (ps.includes(name) && tables.includes(child)) visit(child, seen);
    dropped.add(name);
    order.push(name);
  };
  for (const t of tables) visit(t, new Set());
  await db.batch([
    db.prepare('PRAGMA defer_foreign_keys = ON'),
    ...found
      .filter((o) => o.type === 'trigger')
      .map((o) => db.prepare(`DROP TRIGGER IF EXISTS "${o.name}"`)),
    ...found
      .filter((o) => o.type === 'view')
      .map((o) => db.prepare(`DROP VIEW IF EXISTS "${o.name}"`)),
    ...order.map((t) => db.prepare(`DROP TABLE IF EXISTS "${t}"`)),
  ]);
};
const bucketKeys = async (bucket: R2Bucket) => {
  for (let cursor: string | undefined; ; ) {
    const page = await bucket.list({ cursor });
    if (page.objects.length > 0) await bucket.delete(page.objects.map((o) => o.key));
    if (!page.truncated) return;
    cursor = page.cursor;
  }
};
await Promise.all([
  wipe(env.DB),
  bucketKeys(env.BUCKET),
  ...Object.entries(env as unknown as Record<string, unknown>)
    .filter(([k]) => k.startsWith('KEYSET_TEST_DB_'))
    .map(([, db]) => wipe(db as D1Database)),
]);
await applySchemaSnapshot(env.DB);
// The migrations release Google and Samsung. Worker tests start dark, in code and in the table, so a flip changes
// no test; a test that needs a release opens it (setWalletReleaseForTest, a row write). The migrated table itself
// is checked by release-mirror.test.ts and test/schema-snapshot.test.ts.
await env.DB.prepare("UPDATE wallet_provider_releases SET state = 'dark'").run();
setWalletReleaseForTest('dark');

const triggers = async () =>
  new Map(
    (
      await env.DB.prepare("SELECT name, sql FROM sqlite_master WHERE type='trigger'").all<{
        name: string;
        sql: string;
      }>()
    ).results.map((row) => [row.name, row.sql]),
  );
type KeysetRow = { id: number; commitment: string };
// One round trip: a trigger fingerprint (count, total sql length and rowids: a dropped, added or
// re-created trigger changes it; the sqlite_master walk below runs only then), the keyset,
// and, when `leaks`, the grant rows that outlived their batch (authority-epochs.md section 1.2).
const state = async (leaks: boolean) => {
  const { DB } = env;
  const [print, keyset, grants] = await DB.batch([
    DB.prepare(
      "SELECT count(*) || ':' || total(length(sql)) || ':' || total(rowid) AS v FROM sqlite_master WHERE type='trigger'",
    ),
    DB.prepare('SELECT id, commitment FROM credential_ref_keyset'),
    DB.prepare(leaks ? 'DELETE FROM authority_grants RETURNING id, purpose' : 'SELECT 1 WHERE 0'),
    ...(leaks ? [DB.prepare('DELETE FROM authority_grant_leaks')] : []),
  ]);
  return {
    print: String((print?.results[0] as { v: string } | undefined)?.v),
    keyset: (keyset?.results ?? []) as KeysetRow[],
    grants: (grants?.results ?? []) as { id: string; purpose: string }[],
  };
};
const migrated = await triggers();
const migratedPrint = (await state(false)).print;
let keysetBefore: KeysetRow[] = [];
beforeEach(async () => {
  keysetBefore = (await state(false)).keyset;
});

// Storage lasts for the whole file, so a trigger or the keyset singleton changed by one test
// must not reach the next. A keyset that was absent may be legitimately initialized by a test
// (later rows depend on it), so only a row that existed before the test is restored. The keyset
// is immutable by trigger, so restoring it drops the guards first; migrated triggers are
// recreated right after.
afterEach(async () => {
  const now = await state(true);
  if (now.print !== migratedPrint) {
    const current = await triggers();
    for (const [name, sql] of current)
      if (migrated.get(name) !== sql) await env.DB.prepare(`DROP TRIGGER "${name}"`).run();
  }
  if (keysetBefore.length > 0 && JSON.stringify(now.keyset) !== JSON.stringify(keysetBefore)) {
    for (const name of [
      'credential_ref_keyset_insert_guard',
      'credential_ref_keyset_no_update',
      'credential_ref_keyset_no_delete',
    ])
      await env.DB.prepare(`DROP TRIGGER IF EXISTS "${name}"`).run();
    await env.DB.prepare('DELETE FROM credential_ref_keyset').run();
    for (const row of keysetBefore)
      await env.DB.prepare('INSERT INTO credential_ref_keyset (id, commitment) VALUES (?, ?)')
        .bind(row.id, row.commitment)
        .run();
  }
  if (now.print !== migratedPrint) {
    const remaining = await triggers();
    for (const [name, sql] of migrated) if (!remaining.has(name)) await env.DB.prepare(sql).run();
  }
  if (now.grants.length > 0)
    throw new Error(
      `AUTHORITY_GRANT_LEAK: ${now.grants.map((r) => r.purpose).join(', ')} left a grant row behind`,
    );
});
