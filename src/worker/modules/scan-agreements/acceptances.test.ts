import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { AgreementAcceptanceListSchema } from '../../../shared/contracts/scan-agreements.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { createAuthStores } from '../../stores.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { grantScanMembership, type ScanKit } from '../scan/test-kit.ts';

const fx = scanningSessionsFixture();
let kit: ScanKit;
let templateId: string;
let orgId: string;
const db = () => kit.env.DB;
const read = (passId: string, headers?: Record<string, string>) =>
  fx.call('GET', `/passes/${passId}/agreements`, undefined, headers);
const plan = (preset: string) =>
  run(db(), 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [preset, orgId]);

async function agreement(
  org: string,
  mode: 'live' | 'test',
  title: string,
  versions: number,
  reaccept: number[] = [],
): Promise<{ id: string; versionIds: string[] }> {
  const id = crypto.randomUUID();
  await run(
    db(),
    `INSERT INTO scan_agreements (id, org_id, mode, kind, title, minors, created_at, updated_at)
     VALUES (?, ?, ?, 'waiver', ?, 'guardian', 1, 1)`,
    [id, org, mode, title],
  );
  const versionIds: string[] = [];
  for (let n = 1; n <= versions; n++) {
    const vid = crypto.randomUUID();
    versionIds.push(vid);
    await run(
      db(),
      `INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at, requires_reaccept)
       VALUES (?, ?, ?, ?, ?, ?, 'Words.', 1, 1, ?)`,
      [vid, id, org, mode, n, `${title} v${n}`, reaccept.includes(n) ? 1 : 0],
    );
  }
  return { id, versionIds };
}

async function accept(
  passId: string,
  versionId: string,
  at: number,
  extra: { guardian?: string; signed?: boolean; org?: string; mode?: 'live' | 'test' } = {},
): Promise<string> {
  const id = crypto.randomUUID();
  await run(
    db(),
    `INSERT INTO scan_agreement_acceptances
       (id, org_id, mode, pass_id, version_id, accepted_at, signer_role, typed_name, minor_name, signature_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Sam Signer', ?, ?)`,
    [
      id,
      extra.org ?? orgId,
      extra.mode ?? 'live',
      passId,
      versionId,
      at,
      extra.guardian ? 'guardian' : 'self',
      extra.guardian ?? null,
      extra.signed ? `orgs/${orgId}/agreements/${id}.sig` : null,
    ],
  );
  return id;
}

beforeAll(async () => {
  await fx.setup();
  kit = fx.kit;
  orgId = kit.org.id;
  templateId = await kit.scanTemplate('Walk-in card', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
});

describe("a pass's agreement acceptances", () => {
  it('lists newest first with only the projection, never the signature key', async () => {
    const pass = await kit.scanPass(templateId);
    const a = await agreement(orgId, 'live', 'Waiver', 2, [2]);
    await accept(pass.id, a.versionIds[0] as string, 1000, { signed: true });
    const newest = await accept(pass.id, a.versionIds[1] as string, 3000, { guardian: 'Kid' });
    const res = await read(pass.id);
    expect(res.status).toBe(200);
    const body = AgreementAcceptanceListSchema.parse(await res.json());
    expect(body.items.map((i) => i.acceptedAt)).toEqual([3000, 1000]);
    expect(body.items[0]).toMatchObject({
      id: newest,
      agreementId: a.id,
      versionId: a.versionIds[1],
      version: 2,
      kind: 'waiver',
      title: 'Waiver v2',
      signerRole: 'guardian',
      typedName: 'Sam Signer',
      minorName: 'Kid',
      hasSignature: false,
      current: true,
    });
    expect(body.items[1]).toMatchObject({ hasSignature: true, current: false, minorName: null });
    expect(JSON.stringify(body)).not.toContain('.sig');
    expect(Object.keys(body.items[0] ?? {}).sort()).toEqual(
      [
        'acceptedAt',
        'agreementId',
        'current',
        'hasSignature',
        'id',
        'kind',
        'minorName',
        'signerRole',
        'title',
        'typedName',
        'version',
        'versionId',
      ].sort(),
    );
  });

  it('is empty for a pass with none', async () => {
    const pass = await kit.scanPass(templateId);
    const res = await read(pass.id);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ items: [] });
  });

  it('bounds the list at 100', async () => {
    const pass = await kit.scanPass(templateId);
    const a = await agreement(orgId, 'live', 'Many', 1);
    for (let i = 0; i < 103; i++) await accept(pass.id, a.versionIds[0] as string, 10 + i);
    const body = AgreementAcceptanceListSchema.parse(await (await read(pass.id)).json());
    expect(body.items).toHaveLength(100);
    expect(body.items[0]?.acceptedAt).toBe(112);
  });

  it('finds no pass of another org', async () => {
    const other = await makeOrg(kit.fx);
    await grantScanMembership(kit.fx, other.id, 'admin-1');
    const tpl = await kit.scanTemplate(
      'Other card',
      { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] },
      { orgId: other.id },
    );
    const pass = await kit.scanPass(tpl, {}, { orgId: other.id });
    const a = await agreement(other.id, 'live', 'Theirs', 1);
    await accept(pass.id, a.versionIds[0] as string, 5, { org: other.id });
    const { headers } = await makeApiKey(kit.fx, { orgId, scopes: ['passes:read', 'scans:read'] });
    const app = createApp({ stores: (e) => createAuthStores(e, kit.clock), clock: kit.clock });
    const res = await app.request(
      `https://wallet.test/api/v1/passes/${pass.id}/agreements`,
      { headers },
      kit.env,
    );
    await expectProblem(res, 404, 'PASS_NOT_FOUND');
  });

  it('finds no pass of the other mode', async () => {
    const pass = await kit.scanPass(templateId, {}, { mode: 'test' });
    const live = await read(pass.id);
    await expectProblem(live, 404, 'PASS_NOT_FOUND');
    const a = await agreement(orgId, 'test', 'Test words', 1);
    await accept(pass.id, a.versionIds[0] as string, 7, { mode: 'test' });
    const inTest = await read(pass.id, fx.fake.admin({ mode: 'test' }));
    expect(inTest.status).toBe(200);
    expect(((await inTest.json()) as { items: unknown[] }).items).toHaveLength(1);
  });

  it('hides the pass from a member without the scanning read capability', async () => {
    const pass = await kit.scanPass(templateId);
    const author = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, orgId, author.id, ['template_author']);
    const headers = fx.fake.session({ userId: author.id, roles: ['user'] });
    await expectProblem(await read(pass.id, headers), 404, 'PASS_NOT_FOUND');
  });

  const keyRead = async (passId: string, scopes: string[]) => {
    const { headers } = await makeApiKey(kit.fx, { orgId, scopes: scopes as never });
    const app = createApp({ stores: (e) => createAuthStores(e, kit.clock), clock: kit.clock });
    return app.request(
      `https://wallet.test/api/v1/passes/${passId}/agreements`,
      { headers },
      kit.env,
    );
  };

  it('refuses a key without the scans:read scope', async () => {
    const pass = await kit.scanPass(templateId);
    await expectProblem(await keyRead(pass.id, ['passes:read']), 403, 'MISSING_SCOPE');
  });

  it('keeps the passes key check on other paths that end in agreements', async () => {
    expect((await keyRead('print', ['scans:read'])).status).toBe(403);
  });

  it('serves a key with scans:read alone', async () => {
    const pass = await kit.scanPass(templateId);
    expect((await keyRead(pass.id, ['scans:read'])).status).toBe(200);
  });

  it('marks a version out of date only when a later one asks to be re-accepted', async () => {
    const current = async (versions: number, reaccept: number[]) => {
      const pass = await kit.scanPass(templateId);
      const a = await agreement(orgId, 'live', 'Reaccept', versions, reaccept);
      await accept(pass.id, a.versionIds[0] as string, 100);
      return AgreementAcceptanceListSchema.parse(await (await read(pass.id)).json()).items[0]
        ?.current;
    };
    expect(await current(3, [])).toBe(true);
    expect(await current(3, [3])).toBe(false);
    expect(await current(3, [2])).toBe(false);
    expect(await current(3, [1])).toBe(true);
  });

  it('is gated by the plan in Live and open in Test', async () => {
    const live = await kit.scanPass(templateId);
    const test = await kit.scanPass(templateId, {}, { mode: 'test' });
    await plan('starter');
    try {
      await expectProblem(await read(live.id), 403, 'FEATURE_NOT_INCLUDED');
      expect((await read(test.id, fx.fake.admin({ mode: 'test' }))).status).toBe(200);
    } finally {
      await plan('legacy');
    }
  });
});
