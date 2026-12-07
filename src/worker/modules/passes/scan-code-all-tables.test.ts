import { afterEach, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { all, first } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import { finishCredentialTransfer, startCredentialTransfer } from './credential-transfer.ts';
import { publishPass } from './publish.ts';
import { getPass } from './repo-read-pass.ts';
import { readScanCodeSeal } from './repo-scan-code-seal.ts';
import { revealScanCode } from './scan-code-seal.ts';
import { setupCodeKit } from './scan-code-test-fixtures.ts';

afterEach(() => setAtRest());

const system = { type: 'system', id: null } as const;

/** Every table and column that can hold text, from the schema. */
async function textColumns(db: D1Database) {
  const tables = await all<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'`,
  );
  const out: { table: string; column: string }[] = [];
  for (const { name } of tables) {
    const cols = await all<{ name: string; type: string }>(
      db,
      `SELECT name, type FROM pragma_table_info('${name}')`,
    );
    for (const c of cols) {
      if (!/INT|REAL|NUM/i.test(c.type)) out.push({ table: name, column: c.name });
    }
  }
  return out;
}

it('holds a pass code in no column of any table after create, publish and a new code', async () => {
  const { kit, make } = await setupCodeKit();
  const made = await make();
  const codeOf = async () => {
    const pass = await getPass(kit.env.DB, made.id);
    if (!pass) throw new Error('Missing pass');
    const seal = await readScanCodeSeal(kit.env.DB, pass.orgId, pass.id);
    return (await revealScanCode(kit.env, pass, seal)) as string;
  };
  const first_ = await codeOf();
  await publishPass(jobCtxOf(kit), {
    passId: made.id,
    cause: 'user_refresh',
    actor: system,
    force: true,
  });
  const expected = await getHolderPass(kit.env.DB, made.id, null);
  if (!expected) throw new Error('Missing holder source');
  const started = await startCredentialTransfer(
    jobCtxOf(kit),
    system,
    made.id,
    { holderEmail: 'all-tables@example.test', ownerUserId: null },
    null,
    { kind: 'tenant-holder', expected },
  );
  if (started.state === 'pending')
    await finishCredentialTransfer(jobCtxOf(kit), started.transferId);
  const second = await codeOf();
  expect(second).not.toBe(first_);

  const columns = await textColumns(kit.env.DB);
  expect(columns.length).toBeGreaterThan(100);
  const found: string[] = [];
  for (const { table, column } of columns) {
    for (const code of [first_, second]) {
      const hit = await first(
        kit.env.DB,
        `SELECT 1 AS hit FROM "${table}" WHERE instr(upper(CAST("${column}" AS TEXT)), ?) > 0 LIMIT 1`,
        [code],
      );
      if (hit) found.push(`${table}.${column}`);
    }
  }
  expect(found).toEqual([]);
});
