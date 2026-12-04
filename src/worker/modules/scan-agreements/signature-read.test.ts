import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { createAuthStores } from '../../stores.ts';
import { insertSignedAcceptance } from '../kiosk/signature-test-fixtures.ts';
import { scanningSessionsFixture } from '../scan/scanning-sessions-test-fixtures.ts';
import { grantScanMembership, type ScanKit } from '../scan/test-kit.ts';

const fx = scanningSessionsFixture();
let kit: ScanKit;
let templateId: string;
let orgId: string;
const db = () => kit.env.DB;
const keyOf = async (id: string) =>
  (
    await first<{ signature_key: string }>(
      kit.env.DB,
      'SELECT signature_key FROM scan_agreement_acceptances WHERE id = ?',
      [id],
    )
  )?.signature_key as string;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

async function agreement(org: string, mode: 'live' | 'test' = 'live') {
  const [id, vid] = [crypto.randomUUID(), crypto.randomUUID()];
  await run(
    db(),
    `INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at) VALUES (?, ?, ?, 'waiver', 'W', 1, 1)`,
    [id, org, mode],
  );
  await run(
    db(),
    `INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at)
     VALUES (?, ?, ?, ?, 1, 'W', 'Words.', 1, 1)`,
    [vid, id, org, mode],
  );
  return vid;
}

/** An acceptance with a signature object stored as the walk-in will store it. */
async function signed(passId: string, org = orgId, mode: 'live' | 'test' = 'live') {
  const id = crypto.randomUUID();
  await insertSignedAcceptance(createJobContext(kit.env, 'sig-read'), {
    id,
    orgId: org,
    mode,
    passId,
    versionId: await agreement(org, mode),
    acceptedAt: 5,
    png: PNG,
  });
  return id;
}
const read = (passId: string, aid: string, headers?: Record<string, string>) =>
  fx.call('GET', `/passes/${passId}/agreements/${aid}/signature`, undefined, headers);
const auditRows = () =>
  all<{ action: string; target_id: string; detail: string }>(
    db(),
    "SELECT action, target_id, detail FROM audit_log WHERE action = 'scan_agreement.signature.read'",
  );

beforeAll(async () => {
  await fx.setup();
  kit = fx.kit;
  orgId = kit.org.id;
  templateId = await kit.scanTemplate('Walk-in card', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
  });
});

describe('signature read', () => {
  it('returns the decrypted PNG, uncached, and audits the read without bytes', async () => {
    const pass = await kit.scanPass(templateId);
    const aid = await signed(pass.id);
    const res = await read(pass.id, aid);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    const rows = (await auditRows()).filter((r) => r.target_id === aid);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).toContain(pass.id);
    expect(rows[0]?.detail).not.toContain('Sam');
  });

  it('stores ciphertext under the acceptance key', async () => {
    const pass = await kit.scanPass(templateId);
    const aid = await signed(pass.id);
    const object = await kit.env.BUCKET.get(await keyOf(aid));
    const raw = new Uint8Array(await (object as R2ObjectBody).arrayBuffer());
    expect(raw.length).toBeGreaterThan(PNG.length);
    expect(Array.from(raw.subarray(0, 8))).not.toEqual(Array.from(PNG.subarray(0, 8)));
  });

  it('is 404 once the signature is deleted, or the acceptance is another pass', async () => {
    const pass = await kit.scanPass(templateId);
    const other = await kit.scanPass(templateId);
    const aid = await signed(pass.id);
    await expectProblem(await read(other.id, aid), 404, 'SIGNATURE_NOT_FOUND');
    await run(db(), 'UPDATE scan_agreement_acceptances SET signature_deleted_at = 9 WHERE id = ?', [
      aid,
    ]);
    await expectProblem(await read(pass.id, aid), 404, 'SIGNATURE_NOT_FOUND');
  });

  it('is 404 when the object is missing', async () => {
    const pass = await kit.scanPass(templateId);
    const aid = await signed(pass.id);
    await kit.env.BUCKET.delete(await keyOf(aid));
    await expectProblem(await read(pass.id, aid), 404, 'SIGNATURE_NOT_FOUND');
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
    const aid = await signed(pass.id, other.id);
    const { headers } = await makeApiKey(kit.fx, {
      orgId,
      expiresAt: kit.clock.now() + 30 * 86_400_000,
      scopes: ['scanning:admin', 'passes:read'] as never,
    });
    const app = createApp({ stores: (e) => createAuthStores(e, kit.clock), clock: kit.clock });
    const res = await app.request(
      `https://wallet.test/api/v1/passes/${pass.id}/agreements/${aid}/signature`,
      { headers },
      kit.env,
    );
    await expectProblem(res, 404, 'PASS_NOT_FOUND');
  });

  it('refuses scanning:read and a member without the manage capability', async () => {
    const pass = await kit.scanPass(templateId);
    const aid = await signed(pass.id);
    const { headers } = await makeApiKey(kit.fx, { orgId, scopes: ['scans:read'] as never });
    const app = createApp({ stores: (e) => createAuthStores(e, kit.clock), clock: kit.clock });
    const res = await app.request(
      `https://wallet.test/api/v1/passes/${pass.id}/agreements/${aid}/signature`,
      { headers },
      kit.env,
    );
    await expectProblem(res, 403, 'MISSING_SCOPE');
    const author = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, orgId, author.id, ['template_author']);
    const member = fx.fake.session({ userId: author.id, roles: ['user'] });
    await expectProblem(await read(pass.id, aid, member), 404, 'PASS_NOT_FOUND');
  });
});
