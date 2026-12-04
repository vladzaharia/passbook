import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fixtures, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';

let h: TestHarness;
const f = () => fixtures(h.env, h.clock);
const SUBJECT = 'Your PassBook email addresses changed';

beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const addVerified = (userId: string, email: string) =>
  run(
    h.env.DB,
    "INSERT INTO user_emails (email, user_id, verified_via, verified_at) VALUES (?, ?, 'magic_link', 0)",
    [email, userId],
  );
const live = async (userId: string, amr: string) =>
  (
    await all<{ n: number }>(
      h.env.DB,
      'SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND amr = ? AND revoked_at IS NULL',
      [userId, amr],
    )
  )[0]?.n;

describe('email change notices', () => {
  it('tells the original address when another one is added', async () => {
    const user = await makeUser(f());
    const session = await makeSession(f(), { userId: user.id });
    h.mail.length = 0;
    const res = await h.call('/api/v1/me/emails', {
      method: 'POST',
      headers: { ...session.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'attacker@example.test' }),
    });
    expect(res.status).toBe(202);
    const notice = h.mail.find((m) => m.subject === SUBJECT && m.to === user.primaryEmail);
    expect(notice?.text).toContain('attacker@example.test');
  });

  it('tells the other addresses and the removed one when an address is removed', async () => {
    const user = await makeUser(f());
    const session = await makeSession(f(), { userId: user.id });
    const extra = 'extra-removed@example.test';
    await addVerified(user.id, extra);
    h.mail.length = 0;
    const res = await h.call(`/api/v1/me/emails/${encodeURIComponent(extra)}`, {
      method: 'DELETE',
      headers: session.headers,
    });
    expect(res.status).toBe(200);
    const to = h.mail.filter((m) => m.subject === SUBJECT).map((m) => m.to);
    expect(to).toContain(user.primaryEmail);
    expect(to).toContain(extra);
  });
});

describe('sign out everywhere by sign-in strength', () => {
  it('an email session ends every email session, past 100, and no Polaris ID session', async () => {
    const user = await makeUser(f());
    const session = await makeSession(f(), { userId: user.id, amr: 'magic_link' });
    await makeSession(f(), { userId: user.id, amr: 'oidc', roles: ['admin'] });
    for (let i = 0; i < 104; i++) await makeSession(f(), { userId: user.id, amr: 'magic_link' });
    const res = await h.call('/api/v1/me/sessions/revoke-all', {
      method: 'POST',
      headers: session.headers,
    });
    expect(res.status).toBe(200);
    expect(await live(user.id, 'magic_link')).toBe(0);
    expect(await live(user.id, 'oidc')).toBe(1);
  });

  it('a Polaris ID session ends all of them', async () => {
    const user = await makeUser(f());
    const strong = await makeSession(f(), { userId: user.id, amr: 'oidc', roles: ['admin'] });
    await makeSession(f(), { userId: user.id, amr: 'magic_link' });
    const res = await h.call('/api/v1/me/sessions/revoke-all', {
      method: 'POST',
      headers: strong.headers,
    });
    expect(res.status).toBe(200);
    expect(await live(user.id, 'magic_link')).toBe(0);
    expect(await live(user.id, 'oidc')).toBe(0);
  });

  it('marks which sessions an email caller can end', async () => {
    const user = await makeUser(f());
    const session = await makeSession(f(), { userId: user.id, amr: 'magic_link' });
    await makeSession(f(), { userId: user.id, amr: 'oidc', roles: ['admin'] });
    const body = (await (
      await h.call('/api/v1/me/sessions', { headers: session.headers })
    ).json()) as {
      items: { revocable: boolean }[];
    };
    expect(body.items.map((s) => s.revocable).sort()).toEqual([false, true]);
  });

  it('POST /auth/logout?all=1 from an email session leaves a Polaris ID session live', async () => {
    const user = await makeUser(f());
    const session = await makeSession(f(), { userId: user.id, amr: 'magic_link' });
    await makeSession(f(), { userId: user.id, amr: 'oidc', roles: ['admin'] });
    const res = await h.call('/auth/logout?all=1', {
      method: 'POST',
      headers: { ...session.headers, accept: 'application/json' },
    });
    expect(res.status).toBe(200);
    expect(await live(user.id, 'magic_link')).toBe(0);
    expect(await live(user.id, 'oidc')).toBe(1);
  });
});
