import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { ORG_SSO_DOMAIN_WINDOW_MS } from '../../../shared/contracts/org-sso.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { f, h, member, org, other, setup, teardown } from '../api-keys/test-kit.ts';
import { dnsSeam } from './dns.ts';
import { checkOrgSsoDomains } from './jobs.ts';

const HOUR = 3_600_000;
const DUE = 6 * HOUR + 60_000;
let answer: 'ok' | 'absent' | 'error' = 'ok';

beforeEach(async () => {
  await setup();
  answer = 'ok';
  dnsSeam.resolver = {
    txt: async (_name: string) => {
      if (answer === 'error') throw new Error('resolver down');
      return answer === 'ok' ? ['passbook-verify=tok'] : [];
    },
  } as never;
  const now = h.clock.now();
  await run(h.env.DB, "DELETE FROM org_sso_configs WHERE id IN ('cfg', 'cfg2')");
  await run(
    h.env.DB,
    `INSERT INTO org_sso_configs (id, org_id, state, issuer, client_id, kek_version, iv, wrapped_dek, ciphertext, created_by, created_at, updated_at)
     VALUES ('cfg', ?, 'enabled', 'https://idp.example.com', 'c', 1, x'00', x'00', x'00', 'u', ?, ?)`,
    [org.id, now, now],
  );
  await run(
    h.env.DB,
    `INSERT INTO org_sso_domains (id, org_id, config_id, domain, token, verified_at, last_checked_at, last_ok_at, created_at)
     VALUES ('dom', ?, 'cfg', 'example.com', 'tok', ?, ?, ?, ?)`,
    [org.id, now, now, now, now],
  );
});
afterEach(() => {
  dnsSeam.resolver = undefined;
  return teardown();
});

const ctx = () => createServiceContext(h.env, { clock: f().clock });
const domain = () =>
  first<{ suspended_at: number | null; error_since: number | null; verified_at: number | null }>(
    h.env.DB,
    "SELECT * FROM org_sso_domains WHERE id = 'dom'",
  );
const config = () =>
  first<{ state: string }>(h.env.DB, "SELECT state FROM org_sso_configs WHERE id = 'cfg'");

describe('org sign-on domain check', () => {
  it('suspends a verified domain at once when the record is absent, and the config with it', async () => {
    h.clock.advance(DUE);
    answer = 'absent';
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).not.toBeNull();
    expect((await config())?.state).toBe('suspended');
    const audit = await first<{ n: number }>(
      h.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action IN ('org_sso.domain_suspended','org_sso.suspended')",
    );
    expect(audit?.n).toBe(2);
  });

  it('suspends on resolver errors only after 50 hours', async () => {
    answer = 'error';
    h.clock.advance(DUE);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.error_since).not.toBeNull();
    expect((await domain())?.suspended_at).toBeNull();
    h.clock.advance(ORG_SSO_DOMAIN_WINDOW_MS - 2 * HOUR);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).toBeNull();
    h.clock.advance(7 * HOUR);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).not.toBeNull();
    expect((await config())?.state).toBe('suspended');
  });

  it('returns a suspended config to draft once the record is back', async () => {
    h.clock.advance(DUE);
    answer = 'absent';
    await checkOrgSsoDomains(ctx());
    answer = 'ok';
    h.clock.advance(DUE);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).toBeNull();
    expect((await config())?.state).toBe('draft');
  });

  it('acts on a domain once its last check is older than six hours, at any minute', async () => {
    answer = 'absent';
    h.clock.advance(5 * HOUR);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).toBeNull();
    h.clock.advance(HOUR + 60_000);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).not.toBeNull();
  });

  it('goes on past a domain another org already holds', async () => {
    await run(
      h.env.DB,
      'UPDATE org_sso_domains SET verified_at = NULL, last_checked_at = 1 WHERE id = ?',
      ['dom'],
    );
    await run(
      h.env.DB,
      `INSERT INTO org_sso_configs (id, org_id, state, issuer, client_id, kek_version, iv, wrapped_dek, ciphertext, created_by, created_at, updated_at)
       VALUES ('cfg2', ?, 'enabled', 'https://idp.example.com', 'c', 1, x'00', x'00', x'00', 'u', 1, 1)`,
      [other.id],
    );
    await run(
      h.env.DB,
      `INSERT INTO org_sso_domains (id, org_id, config_id, domain, token, verified_at, last_checked_at, last_ok_at, created_at)
       VALUES ('dom2', ?, 'cfg2', 'example.com', 'tok', 1, 1, 1, 1)`,
      [other.id],
    );
    await run(
      h.env.DB,
      `INSERT INTO org_sso_domains (id, org_id, config_id, domain, token, created_at) VALUES ('dom3', ?, 'cfg', 'example.org', 'tok', 1)`,
      [org.id],
    );
    await run(h.env.DB, "UPDATE org_sso_domains SET last_checked_at = 0 WHERE id = 'dom3'");
    h.clock.advance(DUE);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.verified_at).toBeNull();
    const third = await first<{ verified_at: number | null }>(
      h.env.DB,
      "SELECT verified_at FROM org_sso_domains WHERE id = 'dom3'",
    );
    expect(third?.verified_at).not.toBeNull();
    // The refused domain is stamped, so it waits its interval instead of heading every batch.
    const held = await first<{ last_checked_at: number }>(
      h.env.DB,
      "SELECT last_checked_at FROM org_sso_domains WHERE id = 'dom'",
    );
    expect(held?.last_checked_at).toBeGreaterThan(1);
  });
});

describe('org sign-on manual check', () => {
  const check = async () =>
    h.call(`/api/v1/orgs/${org.id}/sso/check`, {
      method: 'POST',
      headers: (await member('org_admin')).session.headers,
    });

  it('suspends a verified domain at once on an absent record, like the job', async () => {
    answer = 'absent';
    expect((await check()).status).toBe(200);
    expect((await domain())?.suspended_at).not.toBeNull();
    expect((await config())?.state).toBe('suspended');
  });

  it('counts a resolver error toward the 50 hours without moving their start', async () => {
    answer = 'error';
    const since = h.clock.now() - 49 * HOUR;
    await run(h.env.DB, "UPDATE org_sso_domains SET error_since = ? WHERE id = 'dom'", [since]);
    expect((await check()).status).toBe(200);
    expect((await domain())?.error_since).toBe(since);
    expect((await domain())?.suspended_at).toBeNull();
    h.clock.advance(2 * HOUR);
    await check();
    expect((await domain())?.suspended_at).not.toBeNull();
  });

  it('answers 409 ORG_SSO_DOMAIN_TAKEN when another org holds the verified domain', async () => {
    await run(h.env.DB, "UPDATE org_sso_domains SET verified_at = NULL WHERE id = 'dom'");
    await run(
      h.env.DB,
      `INSERT INTO org_sso_configs (id, org_id, state, issuer, client_id, kek_version, iv, wrapped_dek, ciphertext, created_by, created_at, updated_at)
       VALUES ('cfg2', ?, 'enabled', 'https://idp.example.com', 'c', 1, x'00', x'00', x'00', 'u', 1, 1)`,
      [other.id],
    );
    await run(
      h.env.DB,
      `INSERT INTO org_sso_domains (id, org_id, config_id, domain, token, verified_at, last_checked_at, last_ok_at, created_at)
       VALUES ('dom2', ?, 'cfg2', 'example.com', 'tok2', 1, 1, 1, 1)`,
      [other.id],
    );
    await expectProblem(await check(), 409, 'ORG_SSO_DOMAIN_TAKEN');
  });
});
