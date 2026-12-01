import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/limits.ts';
import { all, first, run as sql } from '../../platform/db.ts';
import { setManagedDeps } from './google-managed-deps.ts';
import { type ManagedKit, managedKit } from './google-managed-kit-fixtures.ts';
import {
  managedIssuerStatus,
  requestManagedIssuer,
  retireManagedIssuer,
} from './google-managed-service.ts';
import { latestManagedRun, runManagedIssuer, startManagedIssuer } from './issuer-provision.ts';
import { findEnrolment } from './repo-enrolments.ts';
import { activeOrgGoogle } from './repo-google-managed.ts';

let m: ManagedKit;
beforeAll(async () => {
  m = await managedKit();
}, 30_000);
afterAll(() => setManagedDeps());

const brand = async (orgId: string, id: string, name: string) => {
  await sql(
    m.k.env.DB,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, ?, '{}', 'active', 1, 1, 1)`,
    [id, orgId, name],
  );
  return id;
};

/** A brand issuer asked for as the org owner and run to the end. */
const issue = async (
  owner: Awaited<ReturnType<ManagedKit['k']['member']>>,
  org: string,
  b: string,
) => {
  const started = await requestManagedIssuer(m.ctx, owner.auth, org, b);
  await runManagedIssuer(m.ctx, started.runId);
  return started.runId;
};

describe('Google brand issuers', () => {
  it('names the issuer after the brand, records it on the brand and gives it its own enrolment key', async () => {
    const org = await m.org('Parent Co');
    const b = await brand(org.id, 'b-name', 'Cafe Brand');
    const owner = await m.k.member(org.id, 'live');
    const runId = await issue(owner, org.id, b);

    expect([...m.stub.issuers.values()]).toContain('Cafe Brand via PassBook');
    expect(
      await first(m.k.env.DB, 'SELECT state FROM identity_runs WHERE id = ?', [runId]),
    ).toEqual({
      state: 'succeeded',
    });
    const cred = await activeOrgGoogle(m.k.env.DB, org.id, 'live', b);
    expect(cred).toMatchObject({ provenance: 'managed', brand_id: b, signer_ref: m.platform.id });
    // The org has no issuer of its own yet, and its status read is separate.
    expect(await activeOrgGoogle(m.k.env.DB, org.id, 'live', null)).toBeNull();
    expect(await latestManagedRun(m.ctx, org.id, null)).toBeNull();
    expect((await managedIssuerStatus(m.ctx, owner.auth as never, org.id, b)).run?.runId).toBe(
      runId,
    );

    const enrol = await findEnrolment(m.k.env.DB, org.id, 'live', 'google', b);
    expect(enrol).toMatchObject({ credential_source_id: cred?.id, enabled_at: null, has_hmac: 1 });
    const orgEnrol = await findEnrolment(m.k.env.DB, org.id, 'live', 'google', null);
    expect(orgEnrol).toBeNull();
  });

  it('allows three on All Access and refuses the fourth with FEATURE_LIMIT_REACHED', async () => {
    const org = await m.org('Three Brands');
    await setLimit(m.k.env.DB, org.id, 'identity.managed', 3);
    const owner = await m.k.member(org.id, 'live');
    for (const n of ['one', 'two', 'three']) {
      const b = await brand(org.id, `b-${n}`, `Brand ${n}`);
      await issue(owner, org.id, b);
    }
    const fourth = await brand(org.id, 'b-four', 'Brand four');
    await expect(requestManagedIssuer(m.ctx, owner.auth, org.id, fourth)).rejects.toMatchObject({
      code: 'FEATURE_LIMIT_REACHED',
    });
  });

  it('counts a run that is still open', async () => {
    const org = await m.org('Open Runs');
    await setLimit(m.k.env.DB, org.id, 'identity.managed', 1);
    const owner = await m.k.member(org.id, 'live');
    const a = await brand(org.id, 'b-open-a', 'Open A');
    const b = await brand(org.id, 'b-open-b', 'Open B');
    await requestManagedIssuer(m.ctx, owner.auth, org.id, a);
    await expect(requestManagedIssuer(m.ctx, owner.auth, org.id, b)).rejects.toMatchObject({
      code: 'FEATURE_LIMIT_REACHED',
    });
    // Asking again for the same brand is not a second slot.
    await expect(requestManagedIssuer(m.ctx, owner.auth, org.id, a)).resolves.toMatchObject({});
  });

  it('retire blocks only its own brand: a new start gets BRAND_ID_RETIRED, the others are untouched', async () => {
    const org = await m.org('Retiring');
    await setLimit(m.k.env.DB, org.id, 'identity.managed', 3);
    const owner = await m.k.member(org.id, 'live');
    const a = await brand(org.id, 'b-ret-a', 'Ret A');
    const b = await brand(org.id, 'b-ret-b', 'Ret B');
    await issue(owner, org.id, a);
    await issue(owner, org.id, b);
    const credA = await activeOrgGoogle(m.k.env.DB, org.id, 'live', a);
    const credB = await activeOrgGoogle(m.k.env.DB, org.id, 'live', b);
    if (!credA || !credB) throw new Error('issuers');

    const done = await retireManagedIssuer(m.ctx, owner.auth, org.id, credA.id);
    expect(done).toMatchObject({ credentialId: credA.id, brandId: a });
    // The audit row is written with the retire, at the time stored on the issuer.
    const audit = await all<{ at: number; detail: string }>(
      m.k.env.DB,
      "SELECT at, detail FROM audit_log WHERE org_id = ? AND action = 'wallet.google_issuer_retired'",
      [org.id],
    );
    const stored = await first<{ retired_at: number }>(
      m.k.env.DB,
      'SELECT retired_at FROM wallet_credentials WHERE id = ?',
      [credA.id],
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]?.at).toBe(stored?.retired_at);
    expect(done.retiredAt).toBe(stored?.retired_at);
    // The row keeps serving existing objects: retired, not revoked.
    expect(
      await first(
        m.k.env.DB,
        'SELECT revoked_at, retired_at FROM wallet_credentials WHERE id = ?',
        [credA.id],
      ),
    ).toMatchObject({ revoked_at: null });
    await expect(retireManagedIssuer(m.ctx, owner.auth, org.id, credA.id)).rejects.toMatchObject({
      code: 'BRAND_ID_RETIRED',
    });

    await expect(
      startManagedIssuer(m.ctx, { orgId: org.id, brandId: a, createdBy: null }),
    ).rejects.toMatchObject({
      status: 409,
      code: 'BRAND_ID_RETIRED',
    });
    // The retired issuer frees its slot: another brand and the org itself can still start.
    const c = await brand(org.id, 'b-ret-c', 'Ret C');
    await issue(owner, org.id, c);
    const orgRun = await requestManagedIssuer(m.ctx, owner.auth, org.id);
    await runManagedIssuer(m.ctx, orgRun.runId);
    expect(await activeOrgGoogle(m.k.env.DB, org.id, 'live', b)).toMatchObject({ id: credB.id });
    const orgIssuer = await activeOrgGoogle(m.k.env.DB, org.id, 'live', null);
    expect(orgIssuer).not.toBeNull();
    // The org's own issuer never retires: org passes would have nowhere to go.
    await expect(
      retireManagedIssuer(m.ctx, owner.auth, org.id, orgIssuer?.id ?? ''),
    ).rejects.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(
      await first(m.k.env.DB, 'SELECT retired_at FROM wallet_credentials WHERE id = ?', [
        orgIssuer?.id ?? '',
      ]),
    ).toMatchObject({ retired_at: null });
  });

  it('refuses another org’s credential and an unknown brand', async () => {
    const org = await m.org('Mine');
    const other = await m.org('Theirs');
    const owner = await m.k.member(org.id, 'live');
    const theirs = await m.k.member(other.id, 'live');
    const b = await brand(other.id, 'b-theirs', 'Theirs');
    await issue(theirs, other.id, b);
    const cred = await activeOrgGoogle(m.k.env.DB, other.id, 'live', b);
    await expect(
      retireManagedIssuer(m.ctx, owner.auth, org.id, cred?.id ?? ''),
    ).rejects.toMatchObject({
      status: 404,
    });
    await expect(requestManagedIssuer(m.ctx, owner.auth, org.id, b)).rejects.toMatchObject({
      code: 'BRAND_NOT_FOUND',
    });
  });

  it('leaves Test mode as it was', async () => {
    const org = await m.org('Test Mode');
    const b = await brand(org.id, 'b-test', 'Test Brand');
    const testOwner = await m.k.member(org.id, 'test');
    await expect(requestManagedIssuer(m.ctx, testOwner.auth, org.id, b)).rejects.toMatchObject({
      code: 'WALLET_MODE_MISMATCH',
    });
    await expect(retireManagedIssuer(m.ctx, testOwner.auth, org.id, 'any')).rejects.toMatchObject({
      code: 'WALLET_MODE_MISMATCH',
    });
    const rows = await all(
      m.k.env.DB,
      "SELECT id FROM wallet_credentials WHERE org_id = ? AND mode = 'test'",
      [org.id],
    );
    expect(rows).toHaveLength(0);
  });
});
