import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { credentialAad, decryptSecretText, loadKekRing } from '../../platform/crypto.ts';
import { all, run as sql } from '../../platform/db.ts';
import { readGoogleSecret, saveSystemCredential } from './credential-system-save.ts';
import { setManagedDeps } from './google-managed-deps.ts';
import { type ManagedKit, managedKit } from './google-managed-kit-fixtures.ts';
import { requestManagedIssuer } from './google-managed-service.ts';
import { runManagedIssuer } from './issuer-provision.ts';
import { findCredential } from './repo-credentials.ts';
import { activeOrgGoogle, activePlatformGoogle } from './repo-google-managed.ts';
import { clearSignerCopies } from './sa-key-stages.ts';
import { shareGoogleIssuer } from './shared-issuer.ts';

let m: ManagedKit;
beforeAll(async () => {
  m = await managedKit();
}, 30_000);
afterAll(() => setManagedDeps());

const brand = async (orgId: string, id: string) => {
  await sql(
    m.k.env.DB,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, ?, '{}', 'active', 1, 1, 1)`,
    [id, orgId, `Brand ${id}`],
  );
  return id;
};

/** Every stored version of every org Google credential, decrypted as written. */
async function orgEnvelopes(): Promise<string[]> {
  const rows = await all<{
    id: string;
    credential_id: string;
    org_id: string;
    mode: string;
    kek_version: number;
    iv: ArrayBuffer;
    wrapped_dek: ArrayBuffer;
    ciphertext: ArrayBuffer;
  }>(
    m.k.env.DB,
    `SELECT v.id, v.credential_id, c.org_id, c.mode, v.kek_version, v.iv, v.wrapped_dek, v.ciphertext
     FROM wallet_credential_versions v JOIN wallet_credentials c ON c.id = v.credential_id
     WHERE c.scope = 'org' AND c.provider = 'google' AND c.signer_ref IS NOT NULL`,
  );
  const ring = await loadKekRing(m.k.env);
  const u8 = (b: ArrayBuffer) => new Uint8Array(b);
  return Promise.all(
    rows.map((r) =>
      decryptSecretText(
        ring,
        {
          kekVersion: r.kek_version,
          iv: u8(r.iv),
          wrappedDek: u8(r.wrapped_dek),
          ciphertext: u8(r.ciphertext),
        },
        credentialAad(r.id, r.org_id, `wallet-credential:${r.credential_id}:org:${r.mode}:google`),
      ),
    ),
  );
}

const platformPem = async () =>
  (await readGoogleSecret(m.ctx, m.platform.id)).credentials.privateKeyPem;

describe('platform Google signer by reference', () => {
  it('provisioning writes no copy of the platform key into an org, brand or shared row', async () => {
    const org = await m.org('Ref Org');
    const owner = await m.k.member(org.id, 'live');
    const b = await brand(org.id, 'b-ref');
    for (const brandId of [undefined, b]) {
      const started = await requestManagedIssuer(m.ctx, owner.auth, org.id, brandId);
      await runManagedIssuer(m.ctx, started.runId);
    }
    const shared = await m.org('Ref Shared');
    const member = await m.k.member(shared.id, 'live');
    await sql(
      m.k.env.DB,
      "INSERT OR IGNORE INTO user_emails (email, user_id, verified_via, verified_at) VALUES (?, ?, 'admin', 1)",
      [member.user.primaryEmail, member.user.id],
    );
    m.stub.issuers.set('8101', 'Shared');
    m.stub.owners.set('8101', [member.user.primaryEmail]);
    await shareGoogleIssuer(m.ctx, member.auth, shared.id, '8101');

    const envelopes = await orgEnvelopes();
    expect(envelopes.length).toBeGreaterThanOrEqual(3);
    const pem = await platformPem();
    for (const text of envelopes) {
      expect(text).not.toContain('privateKeyPem');
      expect(text).not.toContain(pem);
    }
    // Each still signs with PassBook's key, resolved through its reference.
    for (const [id, brandId] of [
      [org.id, null],
      [org.id, b],
      [shared.id, null],
    ] as const) {
      const row = await activeOrgGoogle(m.k.env.DB, id, 'live', brandId);
      const opened = await readGoogleSecret(m.ctx, row?.id ?? '');
      expect(opened).toMatchObject({ storedKey: false });
      expect(opened.credentials.privateKeyPem).toBe(pem);
    }
  });

  it('a platform key rotation reaches brand credentials without a write to them', async () => {
    const org = await m.org('Ref Rotate');
    const owner = await m.k.member(org.id, 'live');
    const b = await brand(org.id, 'b-rot');
    const started = await requestManagedIssuer(m.ctx, owner.auth, org.id, b);
    await runManagedIssuer(m.ctx, started.runId);
    const row = await activeOrgGoogle(m.k.env.DB, org.id, 'live', b);
    if (!row) throw new Error('brand issuer');
    const before = row.current_version_id;

    const platform = await activePlatformGoogle(m.k.env.DB, 'live');
    if (!platform) throw new Error('platform');
    const secret = (await readGoogleSecret(m.ctx, platform.id)).credentials;
    await saveSystemCredential(
      m.ctx,
      {
        orgId: null,
        mode: 'live',
        current: platform,
        secret: { ...secret, privateKeyPem: 'rotated-test-key' },
      },
      'sa_key',
    );
    const opened = await readGoogleSecret(m.ctx, row.id);
    expect(opened.credentials).toMatchObject({ privateKeyPem: 'rotated-test-key' });
    expect((await findCredential(m.k.env.DB, row.id, org.id))?.current_version_id).toBe(before);
  });

  it('clears a copy a referenced row still holds, and never uses it', async () => {
    const org = await m.org('Ref Legacy');
    const platform = await activePlatformGoogle(m.k.env.DB, 'live');
    if (!platform) throw new Error('platform');
    const secret = (await readGoogleSecret(m.ctx, platform.id)).credentials;
    // A pre-0346 row: a full copy of an older key, then the reference.
    const legacy = await saveSystemCredential(
      m.ctx,
      {
        orgId: org.id,
        mode: 'live',
        current: null,
        secret: { ...secret, issuerId: '8202', privateKeyPem: 'stale-copy' },
      },
      'issuer_provision',
    );
    await sql(
      m.k.env.DB,
      "UPDATE wallet_credentials SET signer_ref = ?, provenance = 'managed' WHERE id = ?",
      [platform.id, legacy.id],
    );
    const held = await readGoogleSecret(m.ctx, legacy.id);
    expect(held).toMatchObject({ storedKey: true });
    expect(held.credentials.privateKeyPem).toBe(secret.privateKeyPem);
    expect(held.credentials.issuerId).toBe('8202');

    expect(await clearSignerCopies(m.ctx)).toBeGreaterThanOrEqual(1);
    const cleared = await readGoogleSecret(m.ctx, legacy.id);
    expect(cleared).toMatchObject({ storedKey: false });
    expect(cleared.credentials).toMatchObject({
      issuerId: '8202',
      privateKeyPem: secret.privateKeyPem,
    });
    expect(await clearSignerCopies(m.ctx)).toBe(0);
  });
});
