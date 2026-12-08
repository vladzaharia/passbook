import { unzipSync } from 'fflate';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { persistTemplate } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { subjectExportKey, writeSubjectExport } from '../data-requests/export.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import { EXPORT_ENTITIES, exportPage } from '../org-lifecycle/repo-export.ts';
import { createPassRow } from '../passes/create.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { startCredentialTransfer } from '../passes/credential-transfer.ts';
import { ICON_PNG } from '../passes/pass-test-fixtures.ts';
import { publishPass } from '../passes/publish.ts';
import { listPasses } from '../passes/repo-list.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { GUEST_CODE_SENTINEL, toStoredGuestJson } from '../passes/scan-code-at-rest.ts';
import { readTimedSource } from '../passes/timed-source.ts';
import { pageModel } from '../public/service.ts';
import { convertGuestLegacy } from '../quad-codes/guest-legacy-job.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { approveScanReleases } from '../scan/test-kit-release-fixtures.ts';
import { requireApprovedRelease } from '../templates/releases.ts';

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

/** Every way the code can be written, lower case: spaced, joined and hyphenated. */
const forms = (text: string) =>
  [text, text.replace(/\s+/g, ''), text.replace(/\s+/g, '-')].map((f) => f.toLowerCase());

/** Tables that hold the code nowhere: no stored text value contains any form of it, in any case. */
async function expectNotStored(codes: string[]) {
  const stored = (await textValues()).map((v) => v.toLowerCase());
  for (const code of codes)
    for (const form of forms(code))
      expect(stored.filter((v) => v.includes(form)).map((v) => v.split(':')[0])).toEqual([]);
}

afterEach(() => setAtRest());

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

    await expectNotStored([first1, second]);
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

describe('guest code at emit: switches and publishes', () => {
  it('stores it nowhere with both at-rest switches on', async () => {
    setAtRest({ redact: true });
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const text = (await guestTextOfPass(kit.ctx, pass)) as string;
    expect(await pkpassJson(pass.id)).toContain(text);
    const { code: second } = (await (await rotate(pass.id)).json()) as { code: string };
    await expectNotStored([text, second]);
  });

  it('stores it nowhere after a publish from a template version bump', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const text = (await guestTextOfPass(kit.ctx, pass)) as string;
    const v1 = await kit.registry.resolve(tpl);
    const v2 = kit.registry.add({
      id: tpl,
      orgId: kit.org.id,
      version: 'v2',
      manifest: v1.manifest,
      passJson: { ...v1.passJson, description: 'Updated description' },
      assets: { 'icon.png': ICON_PNG },
    });
    await persistTemplate(kit.fx, v2, { registry: kit.registry });
    await approveScanReleases(kit, tpl, { version: 'v2' });
    const release = await requireApprovedRelease(kit.ctx, tpl, kit.org.id, 'live', 'apple');
    await publishPass(jobCtxOf(kit), {
      passId: pass.id,
      cause: 'template_upgrade',
      actor: { type: 'system', id: null },
      expectedRelease: { id: release.id, generation: release.generation },
      mutate: () => ({ templateVersion: 'v2' }),
    });
    expect((await getPass(kit.env.DB, pass.id))?.templateVersion).toBe('v2');
    expect(await pkpassJson(pass.id)).toContain(text);
    await expectNotStored([text]);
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
    ).rejects.toMatchObject({ code: 'GUEST_CODE_RESERVED' });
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
    const json = { fields: [{ key: 'code', value: 'Code ABCD-EFGH' }] } as never;
    const scope = { keys: new Set(['code']), input: {} };
    expect(() => toStoredGuestJson(json, 'ABCD EFGH', scope)).toThrow();
  });

  it('looks for the halves only in the guest fields and the supplied input', () => {
    const json = {
      expirationDate: '2026-12-06',
      authenticationToken: 'ab3f-http-ABCD-9',
      fields: [
        { key: 'code', value: 'ABCD EFGH' },
        { key: 'when', value: 'ABCD' },
      ],
    } as never;
    const scope = { keys: new Set(['code']), input: { memberName: 'Ann' } };
    expect(() => toStoredGuestJson(json, 'ABCD EFGH', scope)).not.toThrow();
    const typed = { keys: scope.keys, input: { memberName: 'efgh' } };
    expect(() => toStoredGuestJson(json, 'ABCD EFGH', typed)).toThrow();
  });
});

describe('guest code at emit: other paths', () => {
  it('keeps the guest field through a connection credential transfer, and refuses a planted sentinel', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const connectionId = kit.ctx.ids.id();
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `INSERT INTO connections (id,org_id,connector_type,name,generation,created_at,updated_at)
       VALUES (?,?,'demo','source',1,?,?)`,
      [connectionId, pass.orgId, now, now],
    );
    await run(
      kit.env.DB,
      "UPDATE passes SET connection_id = ?, external_ref = 'ref' WHERE id = ?",
      [connectionId, pass.id],
    );
    const live = (await getPass(kit.env.DB, pass.id)) as NonNullable<
      Awaited<ReturnType<typeof getPass>>
    >;
    const expected = (await getHolderPass(kit.env.DB, pass.id, null)) as NonNullable<
      Awaited<ReturnType<typeof getHolderPass>>
    >;
    const transfer = async (personalization: Record<string, unknown>) =>
      startCredentialTransfer(
        jobCtxOf(kit),
        { type: 'connection', id: connectionId },
        pass.id,
        { holderEmail: 'next@example.test', ownerUserId: null },
        null,
        {
          kind: 'connection',
          expected,
          connection: {
            passId: live.id,
            orgId: live.orgId,
            identityId: live.identityId,
            mode: 'live',
            status: live.status,
            expectedVersion: live.version,
            ownerUserId: live.ownerUserId,
            linkGeneration: live.linkGeneration,
            credentialGeneration: live.credentialGeneration,
            lifecycleGeneration: live.lifecycleGeneration,
            credentialKeysetCommitment: await requireCredentialRefKeyset(kit.env.DB, kit.env),
            transferPending: false,
            connectionId,
            externalRef: 'ref',
            generation: 1,
            expectedConnectionMode: 'poll',
          },
          content: { personalization: personalization as never, fieldSources: {} },
        },
      );
    await expect(
      transfer({ memberName: `x ${GUEST_CODE_SENTINEL}`, memberNo: 'FEED' }),
    ).rejects.toMatchObject({ code: 'GUEST_CODE_RESERVED' });
    await expect(transfer({ memberName: 'Fed Name', memberNo: 'FEEDCODE' })).rejects.toMatchObject({
      code: 'GUEST_CODE_RESERVED',
    });
    await transfer({ memberName: 'Fed Name', memberNo: '' });
    const after = await getPass(kit.env.DB, pass.id);
    expect(after?.personalization.memberName).toBe('Fed Name');
    expect(after?.personalization.memberNo).toBe(GUEST_CODE_SENTINEL);
  });

  it('carries the guest sentinel into an identity move replacement, and still refuses it elsewhere', async () => {
    const old = await kit.scanPass(tpl, { plan: 'guest' });
    expect(old.personalization.memberNo).toBe(GUEST_CODE_SENTINEL);
    const release = await requireApprovedRelease(kit.ctx, tpl, kit.org.id, 'live', 'apple');
    const base = {
      orgId: kit.org.id,
      templateId: tpl,
      templateVersion: release.version,
      releaseId: release.id,
      releaseGeneration: release.generation,
      input: old.personalization,
      mode: 'live' as const,
      source: 'manual' as const,
      actor: { type: 'system' as const, id: null },
      execution: { kind: 'system' as const },
    };
    await expect(createPassRow(jobCtxOf(kit), base)).rejects.toMatchObject({
      code: 'GUEST_CODE_RESERVED',
    });
    const next = await createPassRow(jobCtxOf(kit), { ...base, replacement: true });
    expect(next.personalization.memberNo).toBe(GUEST_CODE_SENTINEL);
    expect(await guestTextOfPass(kit.ctx, next)).not.toBeNull();
    expect(await guestTextOfPass(kit.ctx, next)).not.toBe(await guestTextOfPass(kit.ctx, old));
  });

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

describe('guest code canary: transfer and conversion', () => {
  it('stores the previous guest code nowhere after a transfer', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const old = (await guestTextOfPass(kit.ctx, pass)) as string;
    const expected = await getHolderPass(kit.env.DB, pass.id, null);
    if (!expected) throw new Error('Missing holder source');
    const result = await startCredentialTransfer(
      jobCtxOf(kit),
      { type: 'system', id: null },
      pass.id,
      { holderEmail: 'canary@example.test', ownerUserId: null },
      null,
      { kind: 'tenant-holder', expected },
    );
    expect(result.state).toBe('completed');
    expect(await guestTextOfPass(kit.ctx, pass)).not.toBe(old);
    await expectNotStored([old]);
  });

  it('stores the guest code nowhere after the conversion of a legacy copy', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const code = (await guestTextOfPass(kit.ctx, pass)) as string;
    await run(
      kit.env.DB,
      "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', ?) WHERE id = ?",
      [code, pass.id],
    );
    await run(
      kit.env.DB,
      `UPDATE pass_versions SET personalization = json_set(personalization, '$.memberNo', ?),
         pass_json = replace(pass_json, ?, ?) WHERE pass_id = ?`,
      [code, GUEST_CODE_SENTINEL, code, pass.id],
    );
    // The code also sits in a pending copy, spaced, and in the version history in lower case.
    await run(kit.env.DB, 'UPDATE passes SET pending_pass_json = ? WHERE id = ?', [
      JSON.stringify({ note: `code ${code.slice(0, 4)} ${code.slice(4)}` }),
      pass.id,
    ]);
    await run(
      kit.env.DB,
      "UPDATE pass_versions SET pass_json = json_set(pass_json, '$.note', ?) WHERE pass_id = ?",
      [code.toLowerCase(), pass.id],
    );
    await run(
      kit.env.DB,
      "DELETE FROM settings WHERE scope = 'system' AND key IN ('passes.guestQuadLegacyDone', 'passes.guestQuadLegacyCursor')",
    );
    await convertGuestLegacy(createJobContext(kit.env, 'test', { clock: kit.clock }));
    await expectNotStored([code]);
  });
});

describe('guest code in exports', () => {
  async function stored(passId: string) {
    const row = await first<{ personalization: string }>(
      kit.env.DB,
      'SELECT personalization FROM passes WHERE id = ?',
      [passId],
    );
    return JSON.parse(row?.personalization ?? '{}') as Record<string, unknown>;
  }

  it('writes an empty field, never the mark, in the organization export', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    expect((await stored(pass.id)).memberNo).toBe(GUEST_CODE_SENTINEL);
    const entity = EXPORT_ENTITIES.find((e) => e.name === 'passes');
    if (!entity) throw new Error('Missing passes entity');
    const { rows } = await exportPage(kit.env.DB, entity, pass.orgId, 0, 1000);
    const mine = rows.find((r) => r.id === pass.id);
    expect(mine).toBeDefined();
    expect(String(mine?.personalization)).not.toContain(GUEST_CODE_SENTINEL);
    expect(JSON.parse(String(mine?.personalization)).memberNo).toBe('');
  });

  it('writes an empty field, never the mark, in a subject export', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await writeSubjectExport(kit.ctx, pass.orgId, 'req-guest-export', [pass.id]);
    const object = await kit.env.BUCKET.get(subjectExportKey(pass.orgId, 'req-guest-export'));
    const text = await (object as R2ObjectBody).text();
    expect(text).not.toContain(GUEST_CODE_SENTINEL);
    const body = JSON.parse(text) as {
      passes: Array<{ id: string; personalization: Record<string, unknown> }>;
    };
    expect(body.passes.find((p) => p.id === pass.id)?.personalization.memberNo).toBe('');
  });
});
