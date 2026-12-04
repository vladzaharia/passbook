import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { ERASURE_PLAN, PII_COLUMN } from './erasure-plan.ts';

async function columns(): Promise<string[]> {
  const rows = await all<{ t: string; c: string }>(
    env.DB,
    `SELECT m.name AS t, p.name AS c FROM sqlite_master m, pragma_table_info(m.name) p
     WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%' AND m.name NOT LIKE '_cf_%' AND m.name != 'd1_migrations'`,
  );
  return rows.map((r) => `${r.t}.${r.c}`);
}

describe('ERASURE_PLAN against the migrated schema', () => {
  it('classifies every column that may hold personal data', async () => {
    const missing = (await columns()).filter(
      (c) => PII_COLUMN.test(c.split('.')[1] ?? '') && !(c in ERASURE_PLAN),
    );
    expect(missing).toEqual([]);
  });

  it('names no column the schema lacks', async () => {
    const have = new Set(await columns());
    expect(Object.keys(ERASURE_PLAN).filter((c) => !have.has(c))).toEqual([]);
  });

  it('gives every kept column a reason', () => {
    for (const [col, how] of Object.entries(ERASURE_PLAN))
      if (how.startsWith('kept:')) expect(how.length, col).toBeGreaterThan('kept:'.length + 3);
  });
});
