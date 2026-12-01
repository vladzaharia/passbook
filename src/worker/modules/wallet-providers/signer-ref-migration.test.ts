/// <reference types="vite/client" />

// 0346's backfill, run as written against versions stored before it.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import migration from '../../../../migrations/0425_google_signer_ref.sql?raw';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { all, run as sql } from '../../platform/db.ts';
import { readGoogleSecret, saveSystemCredential } from './credential-system-save.ts';
import { setManagedDeps } from './google-managed-deps.ts';
import { type ManagedKit, managedKit } from './google-managed-kit-fixtures.ts';

let m: ManagedKit;
beforeAll(async () => {
  m = await managedKit();
}, 30_000);
afterAll(() => setManagedDeps());

const backfill = migration
  .split('\n')
  .filter((line) => !line.startsWith('--'))
  .join('\n')
  .split(/;\s*\n/)
  .map((s) => s.trim())
  .find((s) => s.startsWith('UPDATE wallet_credential_versions SET signer_ref'));

const signers = (credentialId: string) =>
  all<{ signer_ref: string | null }>(
    m.k.env.DB,
    'SELECT signer_ref FROM wallet_credential_versions WHERE credential_id = ? ORDER BY id',
    [credentialId],
  ).then((rows) => rows.map((r) => r.signer_ref));

describe('0346 signer backfill', () => {
  it('gives every version of a signer-referenced credential its signer, and leaves an own key NULL', async () => {
    if (!backfill) throw new Error('0346 backfill statement');
    const secret = (await readGoogleSecret(m.ctx, m.platform.id)).credentials;
    const save = async (orgName: string, issuerId: string) => {
      const org = await m.org(orgName);
      const first = await saveSystemCredential(
        m.ctx,
        { orgId: org.id, mode: 'live', current: null, secret: { ...secret, issuerId } },
        'issuer_provision',
      );
      return saveSystemCredential(
        m.ctx,
        { orgId: org.id, mode: 'live', current: first, secret: { ...secret, issuerId } },
        'issuer_provision',
      );
    };
    const managed = await save('Backfill Managed', '8501');
    const own = await save('Backfill Own', '8502');
    const db = m.k.env.DB;
    await sql(db, 'UPDATE wallet_credentials SET signer_ref = ? WHERE id = ?', [
      m.platform.id,
      managed.id,
    ]);
    await sql(db, 'UPDATE wallet_credentials SET signer_ref = NULL WHERE id = ?', [own.id]);
    // Versions as stored before 0346: no signer of their own.
    await withoutTrigger(db, 'wallet_credential_versions_no_update', async () => {
      await sql(
        db,
        'UPDATE wallet_credential_versions SET signer_ref = NULL WHERE credential_id IN (?, ?)',
        [managed.id, own.id],
      );
      await sql(db, backfill);
    });
    expect(await signers(managed.id)).toEqual([m.platform.id, m.platform.id]);
    // The accepted gap (0346's comment): a credential whose signer was cleared keeps NULL versions.
    expect(await signers(own.id)).toEqual([null, null]);
  });
});
