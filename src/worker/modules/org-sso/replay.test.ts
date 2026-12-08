import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MockOidc } from '../../../../test/mock-oidc/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { h, member, org, setup, teardown } from '../api-keys/test-kit.ts';
import { createOrgSsoSession } from '../auth/sessions-org-sso.ts';
import { ORG_SSO_COOKIE } from './flows.ts';
import {
  begin,
  enableSso,
  IDP_A,
  idp,
  orgSignIn,
  orgSsoSessions,
  restoreIdps,
  startPath,
} from './sign-in-kit.ts';

let mock: MockOidc;
let slug: string;
let admin: Record<string, string>;
let user: { id: string; email: string };

beforeEach(async () => {
  await setup();
  mock = await idp(IDP_A);
  ({ slug, admin } = await enableSso());
  const m = await member('read_only');
  user = { id: m.user.id, email: m.user.primaryEmail };
});
afterEach(() => {
  restoreIdps();
  teardown();
});

const person = () => ({ sub: 'sub-1', email: user.email });

describe('org sign-on replay, binding and re-check', () => {
  it('uses a flow once: the same callback again signs no one in', async () => {
    const jar = new Map<string, string>();
    const { res, cb } = await orgSignIn(mock, IDP_A, jar, person(), slug);
    expect(res.status).toBe(302);
    const again = await h.call(`${cb.pathname}${cb.search}`, { cookies: new Map(jar) });
    expect(again.status).toBe(400);
    expect((await orgSsoSessions(user.id))?.n).toBe(1);
  });

  it('needs the browser that started the flow', async () => {
    const jar = new Map<string, string>();
    const path = await begin(mock, IDP_A, jar, person(), slug);
    expect((await h.call(path, { cookies: new Map() })).status).toBe(400);
    const wrong = new Map([[ORG_SSO_COOKIE, 'not-the-binding']]);
    expect((await h.call(path, { cookies: wrong })).status).toBe(400);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('refuses an expired flow', async () => {
    const jar = new Map<string, string>();
    const path = await begin(mock, IDP_A, jar, person(), slug);
    h.clock.advance(11 * 60_000);
    expect((await h.call(path, { cookies: jar })).status).toBe(400);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('gives no start when the config is not enabled', async () => {
    await run(h.env.DB, "UPDATE org_sso_configs SET state = 'draft' WHERE org_id = ?", [org.id]);
    expect((await h.call(startPath(slug), { cookies: new Map() })).status).toBe(404);
  });

  it('gives no session when the config was suspended after the flow started', async () => {
    const jar = new Map<string, string>();
    const path = await begin(mock, IDP_A, jar, person(), slug);
    await run(h.env.DB, "UPDATE org_sso_configs SET state = 'suspended' WHERE org_id = ?", [
      org.id,
    ]);
    expect((await h.call(path, { cookies: jar })).status).toBe(403);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('gives no session when the config version moved after the flow started', async () => {
    const jar = new Map<string, string>();
    const path = await begin(mock, IDP_A, jar, person(), slug);
    await run(h.env.DB, 'UPDATE org_sso_configs SET version = version + 1 WHERE org_id = ?', [
      org.id,
    ]);
    expect((await h.call(path, { cookies: jar })).status).toBe(403);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('gives no session when the domain was suspended after the flow started', async () => {
    const jar = new Map<string, string>();
    const path = await begin(mock, IDP_A, jar, person(), slug);
    await run(h.env.DB, 'UPDATE org_sso_domains SET suspended_at = ? WHERE org_id = ?', [
      h.clock.now(),
      org.id,
    ]);
    expect((await h.call(path, { cookies: jar })).status).toBe(403);
    expect((await orgSsoSessions())?.n).toBe(0);
  });

  it('re-checks config and domain inside the session insert itself', async () => {
    const ctx = createServiceContext(h.env, { clock: h.clock });
    const input = {
      userId: user.id,
      orgId: org.id,
      configVersion: 1,
      issuer: IDP_A,
      subject: 'sub-1',
      domain: 'example.com',
      ipPrefix: null,
      userAgent: null,
    };
    // No linked identity yet, so even a live config gives nothing.
    await expect(createOrgSsoSession(ctx, input)).rejects.toMatchObject({
      code: 'ORG_SSO_UNAVAILABLE',
    });
    await run(
      h.env.DB,
      'INSERT INTO org_sso_identities (org_id, issuer, subject, user_id, created_at, last_sign_in_at) VALUES (?, ?, ?, ?, ?, ?)',
      [org.id, IDP_A, 'sub-1', user.id, h.clock.now(), h.clock.now()],
    );
    const version = (
      await first<{ version: number }>(
        h.env.DB,
        'SELECT version FROM org_sso_configs WHERE org_id = ?',
        [org.id],
      )
    )?.version;
    const live = { ...input, configVersion: version ?? 0 };
    // A stale domain check, a suspended domain, an old version and a suspended config each give no row.
    await run(h.env.DB, 'UPDATE org_sso_domains SET last_ok_at = ? WHERE org_id = ?', [
      h.clock.now() - 51 * 3_600_000,
      org.id,
    ]);
    await expect(createOrgSsoSession(ctx, live)).rejects.toMatchObject({
      code: 'ORG_SSO_UNAVAILABLE',
    });
    await run(h.env.DB, 'UPDATE org_sso_domains SET last_ok_at = ? WHERE org_id = ?', [
      h.clock.now(),
      org.id,
    ]);
    await expect(
      createOrgSsoSession(ctx, { ...live, configVersion: live.configVersion + 1 }),
    ).rejects.toMatchObject({ code: 'ORG_SSO_UNAVAILABLE' });
    await run(h.env.DB, "UPDATE org_sso_configs SET state = 'suspended' WHERE org_id = ?", [
      org.id,
    ]);
    await expect(createOrgSsoSession(ctx, live)).rejects.toMatchObject({
      code: 'ORG_SSO_UNAVAILABLE',
    });
    await run(h.env.DB, "UPDATE org_sso_configs SET state = 'enabled' WHERE org_id = ?", [org.id]);
    const made = await createOrgSsoSession(ctx, live);
    expect(made.maxAgeSeconds).toBe(12 * 3600);
    expect((await orgSsoSessions(user.id))?.n).toBe(1);
  });

  it('records a test flow without a session', async () => {
    const res = await h.call(`/api/v1/orgs/${org.id}/sso/test`, { method: 'POST', headers: admin });
    expect(res.status, await res.clone().text()).toBe(200);
    const { url } = (await res.json()) as { url: string };
    const path = url.replace(/^https?:\/\/[^/]+/, '');
    const jar = new Map<string, string>();
    mock.addUser(person());
    const start = await h.call(path, { cookies: jar });
    expect(start.status).toBe(302);
    // The ticket is single use.
    expect((await h.call(path, { cookies: new Map() })).status).toBe(400);
    const loc = new URL(start.headers.get('location') ?? '');
    loc.searchParams.set('login_hint', 'sub-1');
    const authz = await mock.handle(new Request(loc.toString().replace(IDP_A, 'http://mock')));
    const cb = new URL(authz.headers.get('location') ?? '');
    expect((await h.call(`${cb.pathname}${cb.search}`, { cookies: jar })).status).toBe(200);
    expect((await orgSsoSessions())?.n).toBe(0);
    const cfg = await first<{ tested_at: number | null; tested_by: string | null }>(
      h.env.DB,
      'SELECT tested_at, tested_by FROM org_sso_configs WHERE org_id = ?',
      [org.id],
    );
    expect(cfg?.tested_at).not.toBeNull();
    const tested = await all(
      h.env.DB,
      "SELECT 1 FROM audit_log WHERE org_id = ? AND action = 'org_sso.tested'",
      [org.id],
    );
    expect(tested.length).toBe(1);
    expect(
      await first(h.env.DB, 'SELECT 1 FROM org_sso_identities WHERE org_id = ?', [org.id]),
    ).toBeNull();
  });
});
