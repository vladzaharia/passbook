// W16-04: a credential version reads only for the owner that holds it; the platform's is not an org's.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readGoogleSecret, saveSystemCredential } from './credential-system-save.ts';
import { setManagedDeps } from './google-managed-deps.ts';
import { type ManagedKit, managedKit } from './google-managed-kit-fixtures.ts';
import { versionRow } from './repo-google-managed.ts';

let m: ManagedKit;
beforeAll(async () => {
  m = await managedKit();
}, 30_000);
afterAll(() => setManagedDeps());

describe('versionRow', () => {
  it('binds the owner: the platform owner never returns an org credential and the reverse', async () => {
    const org = await m.org('Scope Org');
    const secret = { ...(await readGoogleSecret(m.ctx, m.platform)).credentials, issuerId: '7700' };
    const own = await saveSystemCredential(
      m.ctx,
      {
        orgId: org.id,
        mode: 'live',
        current: null,
        secret,
        origin: { provenance: 'managed', signerRef: m.platform.id },
      },
      'issuer_provision',
    );
    const db = m.k.env.DB;
    expect(await versionRow(db, { orgId: null, mode: 'live' }, m.platform.id, null)).not.toBeNull();
    expect(await versionRow(db, { orgId: org.id, mode: 'live' }, m.platform.id, null)).toBeNull();
    expect(await versionRow(db, { orgId: org.id, mode: 'live' }, own.id, null)).not.toBeNull();
    expect(await versionRow(db, { orgId: null, mode: 'live' }, own.id, null)).toBeNull();
    expect(await versionRow(db, { orgId: org.id, mode: 'test' }, own.id, null)).toBeNull();
  });
});
