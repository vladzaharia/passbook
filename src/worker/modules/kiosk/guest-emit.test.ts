import { unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { createApp } from '../../app.ts';
import { all, first } from '../../platform/db.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { pageModel } from '../public/service.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';

let kit: ScanKit;
let tpl: string;
let rotate: (passId: string) => Promise<Response>;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  const app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  rotate = (passId) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1/passes/${passId}/guest-code`,
        {
          method: 'POST',
          headers: {
            ...fake.session({ userId: 'admin-1', roles: ['user'] }),
            'content-type': 'application/json',
          },
        },
        kit.env,
      ),
    );
}, 30_000);

/** Every stored TEXT value of every table, as `table.column: value`. */
async function textValues(): Promise<string[]> {
  const tables = await all<{ name: string }>(
    kit.env.DB,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  );
  const out: string[] = [];
  for (const { name } of tables) {
    const cols = await all<{ name: string; type: string }>(
      kit.env.DB,
      `SELECT name, type FROM pragma_table_info('${name}')`,
    );
    for (const col of cols.filter((c) => /TEXT|CHAR|CLOB|^$/i.test(c.type))) {
      const rows = await all<{ v: string | null }>(
        kit.env.DB,
        `SELECT "${col.name}" AS v FROM "${name}" WHERE typeof("${col.name}") = 'text'`,
      );
      for (const r of rows) out.push(`${name}.${col.name}: ${r.v}`);
    }
  }
  return out;
}

const forms = (text: string) => [text, text.replace(/\s+/g, '')];

async function pkpassJson(passId: string): Promise<string> {
  const pass = await getPass(kit.env.DB, passId);
  const object = await kit.env.BUCKET.get(pass?.objectKey ?? '');
  const files = unzipSync(new Uint8Array(await (object as R2ObjectBody).arrayBuffer()));
  return new TextDecoder().decode(files['pass.json']);
}

describe('guest code at emit', () => {
  it('shows the code on the wallet pass and holder page, and stores it nowhere', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const first1 = (await guestTextOfPass(kit.ctx, pass)) as string;
    expect(first1).toMatch(/^[A-Z0-9]{4} [A-Z0-9]{4}$/);
    expect(await pkpassJson(pass.id)).toContain(first1);
    const live = (await getPass(kit.env.DB, pass.id)) as NonNullable<
      Awaited<ReturnType<typeof getPass>>
    >;
    expect(JSON.stringify((await pageModel(kit.ctx, live)).passJson)).toContain(first1);

    const res = await rotate(pass.id);
    expect(res.status).toBe(200);
    const { code: second } = (await res.json()) as { code: string };
    expect(second).not.toBe(first1);
    expect(await guestTextOfPass(kit.ctx, pass)).toBe(second);
    expect(await pkpassJson(pass.id)).toContain(second);
    const rotated = (await getPass(kit.env.DB, pass.id)) as NonNullable<typeof live>;
    expect(JSON.stringify((await pageModel(kit.ctx, rotated)).passJson)).toContain(second);

    const stored = await textValues();
    for (const code of [first1, second])
      for (const form of forms(code))
        expect(stored.filter((v) => v.includes(form)).map((v) => v.split(':')[0])).toEqual([]);
    expect(
      (
        await first<{ n: number }>(
          kit.env.DB,
          'SELECT COUNT(*) AS n FROM pass_quad_codes WHERE pass_id = ?',
          [pass.id],
        )
      )?.n,
    ).toBeGreaterThan(0);
  });
});
