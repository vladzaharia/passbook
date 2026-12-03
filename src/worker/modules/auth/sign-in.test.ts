import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fixtures,
  makeOrg,
  makePass,
  makeTemplate,
  makeUser,
} from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { harness, type Jar, type SentMail, type TestHarness } from './test-support.ts';

let h: TestHarness;
let n = 0;
const addr = () => `si${++n}${Math.random().toString(36).slice(2, 8)}@example.test`;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const signIn = (email: string, extra: object = {}, jar: Jar = new Map()) =>
  h.call('/auth/sign-in', {
    method: 'POST',
    json: { email, turnstileToken: 'ok', ...extra },
    cookies: jar,
  });

async function linkPolaris(groups: string[], status: 'active' | 'disabled' = 'active') {
  const user = await makeUser(fixtures(h.env));
  await run(h.env.DB, 'UPDATE users SET status = ? WHERE id = ?', [status, user.id]);
  await run(
    h.env.DB,
    `INSERT INTO auth_identities (provider, subject, user_id, email_claim, email_verified, groups, created_at)
     VALUES ('pocketid', ?, ?, ?, 1, ?, 1)`,
    [`sub-${user.id}`, user.id, user.primaryEmail, JSON.stringify(groups)],
  );
  return user.primaryEmail;
}
const staff = () => linkPolaris(['wallet_admins']);

/** Status, body and headers with the volatile ones removed; the binding cookie keeps its attributes only. */
async function shape(res: Response) {
  const headers = [...res.headers]
    .filter(([k]) => k !== 'date' && !k.startsWith('x-request') && k !== 'set-cookie')
    .map(([k, v]) => `${k}: ${v.replace(/'nonce-[^']*'/g, "'nonce-*'")}`)
    .sort();
  const cookies = res.headers.getSetCookie().map((c) => c.replace(/=[^;]*/, '=*'));
  return JSON.stringify({ status: res.status, body: await res.text(), headers, cookies });
}

const count = async (table: string) =>
  (await first<{ n: number }>(h.env.DB, `SELECT count(*) AS n FROM ${table}`))?.n ?? 0;
const mailTo = (mail: SentMail[], email: string) => mail.filter((m) => m.to === email);

describe('POST /auth/sign-in', () => {
  it('redirects a Polaris-linked account with a role, carrying a sanitized next', async () => {
    const email = await staff();
    const res = await signIn(email, { next: '/admin' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      method: 'redirect',
      provider: { id: 'pocketid', label: 'Polaris ID' },
      url: '/auth/oidc/start?next=%2Fadmin',
    });
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '%2F%2Fevil.example',
    '/%2F/evil.example',
    'javascript:alert(1)',
    'http://evil.example/admin',
    '\\\\evil.example',
  ])('never lets next=%s leave the origin', async (next) => {
    const email = await staff();
    const body = (await (await signIn(email, { next })).json()) as { method: string; url: string };
    expect(body.method).toBe('redirect');
    expect(body.url).toMatch(/^\/auth\/oidc\/start(\?next=[^/\\]*)?$/);
    expect(new URL(body.url, 'https://passbook.mobile').origin).toBe('https://passbook.mobile');
    expect(body.url).not.toMatch(/(?:^|[^:])\/\/|\\|evil\.example(?!$)/);
  });

  it('answers unknown, holder-only, disabled, no-role and over-cap addresses identically', async () => {
    const f = fixtures(h.env);
    const holder = addr();
    await makePass(f, {
      orgId: (await makeOrg(f)).id,
      template: makeTemplate().resolved,
      holderEmail: holder,
    });
    const disabled = await linkPolaris(['wallet_admins'], 'disabled');
    const noRole = await linkPolaris(['some_other_group']);
    const capped = await staff();
    const shapes: string[] = [];
    for (const email of [addr(), holder, disabled, noRole])
      shapes.push(await shape(await signIn(email)));
    // The cap counts per address: the 11th request for one address falls back, it is not a 429.
    for (let i = 0; i < 10; i++) await signIn(capped);
    shapes.push(await shape(await signIn(capped)));
    expect(shapes).toEqual(shapes.map(() => shapes[0]));
    expect(shapes[0]).toContain('{\\"method\\":\\"email\\"}');
    expect(shapes[0]).toContain('"status":200');
  });

  it('sends mail for a known address and none for an unknown one, as /auth/magic/request does', async () => {
    const known = (await makeUser(fixtures(h.env))).primaryEmail;
    const unknown = addr();
    expect((await signIn(known)).status).toBe(200);
    expect((await signIn(unknown)).status).toBe(200);
    expect(mailTo(h.mail, known)).toHaveLength(1);
    expect(mailTo(h.mail, unknown)).toHaveLength(0);
  });

  it('passes prefer through to the email branch', async () => {
    const known = (await makeUser(fixtures(h.env))).primaryEmail;
    await signIn(known, { prefer: 'code' });
    expect(h.mail[0]?.subject).toBe('Your sign-in code');
  });

  it('writes no flow, link, session or mail on the redirect branch', async () => {
    const email = await staff();
    const tables = ['oidc_flows', 'magic_links', 'sessions'];
    const before = await Promise.all(tables.map(count));
    const others = async () =>
      all(h.env.DB, "SELECT key, count FROM counters WHERE key NOT LIKE 'sign-in:discover:%'");
    const countersBefore = await others();
    expect((await (await signIn(email)).json()) as { method: string }).toMatchObject({
      method: 'redirect',
    });
    expect(await Promise.all(tables.map(count))).toEqual(before);
    expect(await others()).toEqual(countersBefore);
    expect(h.mail).toHaveLength(0);
  });

  it('requires and verifies Turnstile before discovering anything', async () => {
    const email = await staff();
    expect((await signIn(email, { turnstileToken: 'nope' })).status).toBe(403);
    h.turnstileOk.value = false;
    expect((await signIn(email)).status).toBe(403);
    h.turnstileOk.value = true;
    const missing = await h.call('/auth/sign-in', { method: 'POST', json: { email } });
    expect(missing.status).toBe(422);
  });

  it('refuses a bad body and a cross-site post', async () => {
    expect((await signIn('not-an-email')).status).toBe(422);
    const cross = await h.call('/auth/sign-in', {
      method: 'POST',
      json: { email: addr(), turnstileToken: 'ok' },
      headers: { 'sec-fetch-site': 'cross-site' },
    });
    expect(cross.status).toBe(403);
  });

  it('answers 503 only on the email outcome while email sign-in is off', async () => {
    const email = await staff();
    await run(
      h.env.DB,
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('platform', 'auth.magicLinkEnabled', 'false', 0)",
    );
    clearSettingsCache(h.env.DB);
    try {
      expect((await signIn(email)).status).toBe(200);
      expect((await signIn(addr())).status).toBe(503);
    } finally {
      await run(h.env.DB, "DELETE FROM settings WHERE key = 'auth.magicLinkEnabled'");
      clearSettingsCache(h.env.DB);
    }
  });

  it('logs the method and provider, never the address', async () => {
    const lines: string[] = [];
    let staffEmail = '';
    const spies = (['log', 'info', 'warn', 'error'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((line: unknown) => {
        lines.push(String(line));
      }),
    );
    try {
      staffEmail = await staff();
      const known = (await makeUser(fixtures(h.env))).primaryEmail;
      await signIn(staffEmail);
      await signIn(known);
      await signIn(addr());
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    const joined = lines.join('\n');
    expect(joined).toContain('auth.sign_in.discovered');
    expect(joined).toContain('"method":"redirect"');
    expect(joined).toContain('"provider":"pocketid"');
    for (const email of [staffEmail.toLowerCase(), 'example.test'])
      expect(joined.toLowerCase()).not.toContain(email);
  });

  it('never upgrades an email-link session: Polaris-linked admin address stays holder-only', async () => {
    const email = await staff();
    const jar: Jar = new Map();
    await signIn(email, {}, jar);
    // A linked admin is redirected, so no mail exists from discovery; the email path still gives a user session.
    await h.call('/auth/magic/request', {
      method: 'POST',
      json: { email, turnstileToken: 'ok' },
      cookies: jar,
    });
    const token = /t=([\w-]+)/.exec(h.mail[0]?.text ?? '')?.[1] ?? '';
    const consumed = await h.call('/auth/magic/consume', {
      method: 'POST',
      body: new URLSearchParams({ token }),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      cookies: jar,
    });
    expect(consumed.status).toBe(303);
    const session = (await (await h.call('/api/v1/session', { cookies: jar })).json()) as {
      amr: string;
      roles: string[];
    };
    expect(session).toMatchObject({ amr: 'magic_link', roles: ['user'] });
  });
});
