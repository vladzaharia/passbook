import { beforeEach, describe, expect, it } from 'vitest';
import { makeApiKey, makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { revokeOrgSsoAccess } from '../auth/sessions.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';

let kit: ScanKit;
let otherOrg: string;

/** A person on `email` with an org sign-on session, a CLI token and a staff-link scanner (with a live job) in `orgId`. */
async function person(orgId: string, email: string) {
  const user = await makeUser(kit.fx, { primaryEmail: `${kit.fx.ids.id()}.${email}` });
  const session = await makeSession(kit.fx, { userId: user.id, amr: 'org_sso', scopeOrg: orgId });
  const key = await makeApiKey(kit.fx, { orgId });
  await run(
    kit.env.DB,
    `INSERT INTO cli_sessions (id, device_hash, code_mac, state, client, created_at, expires_at, user_id, org_id, token_id)
     VALUES (?, ?, ?, 'approved', '{}', 1, 9, ?, ?, ?)`,
    [kit.fx.ids.id(), kit.fx.ids.token(), kit.fx.ids.token(), user.id, orgId, key.id],
  );
  const scanner = await kit.scanner();
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at)
     SELECT 'ss-' || id, org_id, mode, 'Door', 'active', settings, time_zone, 1, 1 FROM scanners WHERE id = ?`,
    [scanner.id],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode, staff_user_id)
     SELECT id, 'ss-' || id, org_id, mode, ? FROM scanners WHERE id = ?`,
    [user.id, scanner.id],
  );
  const jobId = `tj-${kit.fx.ids.id()}`;
  await run(
    kit.env.DB,
    `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
       creator_epoch, binding, lock, target_count, created_at)
     SELECT ?, org_id, mode, 'spares', 'pending', id, 'user', 'u', '', '{}', NULL, 'none', 1, 0 FROM scanners WHERE id = ?`,
    [jobId, scanner.id],
  );
  return { user, session, key: key.id, scanner: scanner.id, jobId };
}

const ended = async (p: Awaited<ReturnType<typeof person>>) => ({
  token: (
    await first<{ revoked_at: number | null }>(
      kit.env.DB,
      'SELECT revoked_at FROM api_keys WHERE id = ?',
      [p.key],
    )
  )?.revoked_at,
  scanner: (
    await first<{ revoked_at: number | null }>(
      kit.env.DB,
      'SELECT revoked_at FROM scanners WHERE id = ?',
      [p.scanner],
    )
  )?.revoked_at,
  job: (
    await first<{ state: string }>(kit.env.DB, 'SELECT state FROM nfc_tag_jobs WHERE id = ?', [
      p.jobId,
    ])
  )?.state,
});

beforeEach(async () => {
  kit = await setupScanKit();
  otherOrg = (await makeOrg(kit.fx)).id;
});

describe('org-wide and per-domain org sign-on revocation', () => {
  it('ends tokens, staff links and live jobs of everyone in the org, and no other org', async () => {
    const a = await person(kit.org.id, 'a@acme.test');
    const b = await person(kit.org.id, 'b@beta.test');
    const elsewhere = await person(otherOrg, 'c@acme.test');
    await revokeOrgSsoAccess(createServiceContext(kit.env), kit.org.id);
    for (const p of [a, b]) expect(await ended(p)).toMatchObject({ job: 'cancelled' });
    for (const p of [a, b]) {
      const e = await ended(p);
      expect(e.token).not.toBeNull();
      expect(e.scanner).not.toBeNull();
    }
    const e = await ended(elsewhere);
    expect(e.token).toBeNull();
    expect(e.scanner).toBeNull();
    expect(e.job).toBe('pending');
  });

  it('ends only the people of the domain for a domain revocation', async () => {
    const a = await person(kit.org.id, 'a@acme.test');
    const b = await person(kit.org.id, 'b@beta.test');
    const elsewhere = await person(otherOrg, 'c@acme.test');
    await revokeOrgSsoAccess(createServiceContext(kit.env), kit.org.id, 'acme.test');
    const ea = await ended(a);
    expect(ea.token).not.toBeNull();
    expect(ea.scanner).not.toBeNull();
    expect(ea.job).toBe('cancelled');
    for (const p of [b, elsewhere]) {
      const e = await ended(p);
      expect(e).toMatchObject({ token: null, scanner: null, job: 'pending' });
    }
    const bump = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND revoked_at IS NOT NULL',
      [b.user.id],
    );
    expect(bump?.n).toBe(0);
  });
});
