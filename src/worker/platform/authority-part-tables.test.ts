// Every migrated table is on one of the engine's lists, so a part never names a table nobody classified.
import { describe, expect, it } from 'vitest';
import { db } from './authority-ext-fixtures.ts';
import { classOf, edgesOf } from './authority-part-class.ts';
import {
  PART_EDGES,
  PART_EXEMPT,
  PART_READ_ORG,
  PLATFORM_PART_TABLES,
  PLATFORM_SHARED_TABLES,
} from './authority-part-tables.ts';
import {
  APPEND_ONLY_TABLES,
  AUTHORITY_TABLES,
  GUARDED_TABLES,
  HOLDER_PART_PINS,
  ORG_BEARING_TABLES,
  PASS_BEARING_TABLES,
  TRIGGER_WRITES_GUARDED,
} from './authority-tables.ts';
import { all } from './db.ts';

const tables = async () =>
  (
    await all<{ name: string }>(
      db,
      // d1_migrations is D1's own migration ledger, not app data.
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'",
    )
  ).map((t) => t.name);
const columns = async (table: string) =>
  (await all<{ name: string }>(db, `SELECT name FROM pragma_table_info('${table}')`)).map(
    (c) => c.name,
  );

const PART_LISTS: Record<string, readonly string[]> = {
  PART_EDGES: Object.keys(PART_EDGES),
  PLATFORM_PART_TABLES,
  PLATFORM_SHARED_TABLES,
  PART_EXEMPT: Object.keys(PART_EXEMPT),
  PART_READ_ORG: Object.keys(PART_READ_ORG),
};
const ENGINE = new Set<string>([
  ...Object.keys(GUARDED_TABLES),
  ...AUTHORITY_TABLES,
  ...APPEND_ONLY_TABLES,
  ...TRIGGER_WRITES_GUARDED,
  ...ORG_BEARING_TABLES,
  ...PASS_BEARING_TABLES,
  ...Object.keys(HOLDER_PART_PINS),
]);

describe('part table lists', () => {
  it('put every migrated table on some list', async () => {
    const listed = new Set([...ENGINE, ...Object.values(PART_LISTS).flat()]);
    expect((await tables()).filter((t) => !listed.has(t))).toEqual([]);
  });

  it('name only migrated tables, each on one part list and none the engine already ties', async () => {
    const real = new Set(await tables());
    const seen = new Map<string, string>();
    for (const [list, names] of Object.entries(PART_LISTS))
      for (const t of names) {
        expect(real.has(t), `${list}: ${t}`).toBe(true);
        expect(seen.get(t), `${t} on ${list}`).toBeUndefined();
        seen.set(t, list);
        if (list !== 'PART_READ_ORG') expect(ENGINE.has(t), `${list}: ${t}`).toBe(false);
      }
  });

  it('tie each org-less child through columns that exist to a parent a part can tie', async () => {
    for (const [child, edges] of Object.entries(PART_EDGES)) {
      const own = await columns(child);
      expect(own, child).not.toContain('org_id');
      for (const e of edges) {
        expect(own, child).toContain(e.column);
        expect(await columns(e.parent), `${child} -> ${e.parent}`).toContain(e.key);
        expect(classOf(e.parent, new Set()).kind, `${child} -> ${e.parent}`).not.toBe('free');
      }
    }
  });

  it('classify every table: tied, free or refused, never unknown', async () => {
    for (const t of await tables()) {
      let message = '';
      try {
        classOf(t, new Set());
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message, t).not.toMatch(/on no table list/);
    }
    expect(edgesOf('registrations')).toEqual([{ column: 'pass_id', parent: 'passes', key: 'id' }]);
  });
});
