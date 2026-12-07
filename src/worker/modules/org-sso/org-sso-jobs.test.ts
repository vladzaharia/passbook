import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ORG_SSO_DOMAIN_WINDOW_MS } from '../../../shared/contracts/org-sso.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { f, h, org, setup, teardown } from '../api-keys/test-kit.ts';
import { dnsSeam } from './dns.ts';
import { checkOrgSsoDomains, hourlyOrgSsoDomains } from './jobs.ts';

const HOUR = 3_600_000;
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
  await run(h.env.DB, "DELETE FROM org_sso_configs WHERE id = 'cfg'");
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
    h.clock.advance(HOUR + 60_000);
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
    h.clock.advance(HOUR + 60_000);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.error_since).not.toBeNull();
    expect((await domain())?.suspended_at).toBeNull();
    h.clock.advance(ORG_SSO_DOMAIN_WINDOW_MS - 2 * HOUR);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).toBeNull();
    h.clock.advance(3 * HOUR);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).not.toBeNull();
    expect((await config())?.state).toBe('suspended');
  });

  it('returns a suspended config to draft once the record is back', async () => {
    h.clock.advance(HOUR + 60_000);
    answer = 'absent';
    await checkOrgSsoDomains(ctx());
    answer = 'ok';
    h.clock.advance(HOUR + 60_000);
    await checkOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).toBeNull();
    expect((await config())?.state).toBe('draft');
  });

  it('acts only in minute 7 of the hour', async () => {
    answer = 'absent';
    h.clock.advance(HOUR + 60_000);
    while (new Date(h.clock.now()).getUTCMinutes() === 7) h.clock.advance(60_000);
    await hourlyOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).toBeNull();
    while (new Date(h.clock.now()).getUTCMinutes() !== 7) h.clock.advance(60_000);
    await hourlyOrgSsoDomains(ctx());
    expect((await domain())?.suspended_at).not.toBeNull();
  });
});
