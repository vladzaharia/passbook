import { unzipSync } from 'fflate';
import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { listPasses } from '../passes/repo-list.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { GUEST_CODE_SENTINEL, toStoredGuestJson } from '../passes/scan-code-at-rest.ts';
import { readTimedSource } from '../passes/timed-source.ts';
import { pageModel } from '../public/service.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';

let kit: ScanKit;
let tpl: string;
let app: ReturnType<typeof createApp>;
let fake: ReturnType<typeof fakeAuth>;
let rotate: (passId: string) => Promise<Response>;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate(
    'Guest card',
    {
      actions: [CHECK_IN],
      access: ACCESS,
      roles: { guestCode: 'memberNo' },
    },
    {
      passStyle: {
        generic: {
          primaryFields: [{ key: 'name', label: 'Member', value: '' }],
          secondaryFields: [{ key: 'code', label: 'Code', value: '' }],
        },
      },
      bindings: [{ to: { field: 'code' }, value: '{{memberNo}}' }],
    },
  );
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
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

describe('guest code at emit: display and input', () => {
  it('keeps the code out of the display title, subtitle and list search', async () => {
    const shown = await kit.scanTemplate(
      'Guest display',
      { actions: [CHECK_IN], access: ACCESS, roles: { guestCode: 'memberNo' } },
      { display: { title: '{{memberName}} {{memberNo}}', subtitle: '{{memberNo}}' } },
    );
    const pass = await kit.scanPass(shown, { plan: 'guest' });
    const text = (await guestTextOfPass(kit.ctx, pass)) as string;
    const row = await first<{ t: string | null; s: string | null }>(
      kit.env.DB,
      'SELECT display_title AS t, display_subtitle AS s FROM passes WHERE id = ?',
      [pass.id],
    );
    for (const half of text.split(' ')) {
      expect(`${row?.t} ${row?.s}`).not.toContain(half);
      const found = await listPasses(kit.env.DB, { orgId: pass.orgId, q: half, limit: 50 });
      expect(found.items.filter((p) => p.id === pass.id)).toEqual([]);
    }
  });

  it('refuses the guest sentinel in any supplied input', async () => {
    await expect(
      kit.scanPass(tpl, { plan: 'guest', memberName: `x ${GUEST_CODE_SENTINEL}` }),
    ).rejects.toMatchObject({ code: 'SCAN_CODE_RESERVED' });
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const patch = (input: Record<string, unknown>) =>
      Promise.resolve(
        app.request(
          `${ORIGIN}/api/v1/passes/${pass.id}`,
          {
            method: 'PATCH',
            headers: {
              ...fake.session({ userId: 'admin-1', roles: ['user'] }),
              'content-type': 'application/json',
            },
            body: JSON.stringify({ input }),
          },
          kit.env,
        ),
      );
    expect((await patch({ memberName: GUEST_CODE_SENTINEL })).status).toBe(422);
    expect((await patch({ memberName: 'Renamed' })).status).toBe(200);
  });

  it('redacts a code a template printed with extra text, or refuses to store a leftover half', () => {
    const json = { fields: [{ value: 'Code ABCD-EFGH' }] } as never;
    expect(() => toStoredGuestJson(json, 'ABCD EFGH')).toThrow();
  });
});

describe('guest code at emit: other paths', () => {
  it('hands the timed source the derived code, not the stored sentinel', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const text = (await guestTextOfPass(kit.ctx, pass)) as string;
    const source = await readTimedSource(kit.ctx, pass.id);
    expect(source?.personalization.memberNo).toBe(text);
  });

  it('fails the create on a lost race for the code, leaving no pass or file behind', async () => {
    const before = (await kit.env.BUCKET.list({ prefix: 'passes/' })).objects.length;
    await run(
      kit.env.DB,
      `CREATE TRIGGER force_quad_collision BEFORE INSERT ON pass_quad_codes WHEN NEW.source = 'guest'
       BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: pass_quad_codes.org_id, pass_quad_codes.mode, pass_quad_codes.quad_ref'); END`,
    );
    try {
      await expect(
        kit.scanPass(tpl, { plan: 'guest', memberName: 'Raced Guest' }),
      ).rejects.toMatchObject({
        code: 'QUAD_CODE_EXHAUSTED',
      });
    } finally {
      await run(kit.env.DB, 'DROP TRIGGER force_quad_collision');
    }
    expect((await kit.env.BUCKET.list({ prefix: 'passes/' })).objects.length).toBe(before);
    expect(
      (
        await first<{ n: number }>(
          kit.env.DB,
          "SELECT COUNT(*) AS n FROM passes WHERE personalization LIKE '%Raced Guest%'",
        )
      )?.n,
    ).toBe(0);
  });
});

describe('guest code rotate', () => {
  it('returns the new code when the republish fails after the swap', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await run(
      kit.env.DB,
      `CREATE TRIGGER fail_publish BEFORE UPDATE ON passes WHEN NEW.id = '${pass.id}'
       BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    );
    try {
      const res = await rotate(pass.id);
      expect(res.status).toBe(200);
      const { code } = (await res.json()) as { code: string };
      expect(await guestTextOfPass(kit.ctx, pass)).toBe(code);
    } finally {
      await run(kit.env.DB, 'DROP TRIGGER fail_publish');
    }
  });
});
