// The provisioning review's fences: support only at the signed-in accept, the creator and the paired org invitation
// still standing, one open invitation per address, the reserved slug namespace and the platform's new-org ceiling.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../../test/helpers/denial.ts';
import { withoutTrigger } from '../../../../../test/helpers/triggers.ts';
import { run } from '../../../platform/db.ts';
import { claimSources } from '../repo-sources.ts';
import {
  challenge,
  person,
  post,
  type Rig,
  rig,
  rowsOf,
  teardown,
} from './invitations-test-fixtures.ts';
import { admin } from './platform-test-fixtures.ts';
import {
  assertSupportSignsIn,
  PROVISION_NEW_ORGS_PER_DAY,
  provisionDayStart,
} from './provision-org.ts';

let r: Rig;
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

const ROLES = ['user', 'developer', 'console', 'personal'] as const;
let n = 0;
const slug = () => `hd-${++n}-${r.h.clock.now() % 100_000}`;

async function send(
  body: object,
  email = 'ada@agency.test',
  who?: Awaited<ReturnType<typeof admin>>,
) {
  const by = who ?? (await admin());
  const res = await r.h.call('/api/v1/platform/invitations', {
    method: 'POST',
    headers: by.headers,
    json: { email: r.addr(email), name: 'Ada', ...body },
  });
  return { by, res };
}
async function sent(body: object, email?: string) {
  const { by, res } = await send(body, email);
  expect(res.status).toBe(201);
  const made = (await res.json()) as { id: string; link: string };
  return { by, id: made.id, secret: made.link.split('#')[1] as string };
}
const existing = (extra: object = {}) =>
  sent({ org: { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'] }, ...extra });

async function signedIn(secret: string) {
  const p = await person(r, 'ada@agency.test', [...ROLES]);
  expect((await post(r, '/setup', challenge(secret))).status).toBe(200);
  const id = [...r.idp.signups.keys()].at(-1) as string;
  r.idp.completeSignup(id, p.subject, { email: r.addr('ada@agency.test'), emailVerified: true });
  return p;
}
const accept = (secret: string, headers: Record<string, string>) =>
  post(r, '/accept', { token: secret }, headers);
const grants = async (userId: string) =>
  (
    await rowsOf(
      r,
      'SELECT role FROM platform_role_grants WHERE user_id = ? AND revoked_at IS NULL ORDER BY role',
      [userId],
    )
  ).map((g) => g.role);
const stateOf = async (id: string, by: Awaited<ReturnType<typeof admin>>) => {
  const res = await r.h.call('/api/v1/platform/invitations?limit=50', { headers: by.headers });
  const body = (await res.json()) as { items: { id: string; state: string }[] };
  return body.items.find((i) => i.id === id)?.state;
};

describe('support', () => {
  it('is a platform grant written at accept; Polaris ID never gets a support group', async () => {
    const inv = await existing({ support: true, personal: true });
    const p = await signedIn(inv.secret);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await grants(p.user.id)).toEqual(['personal', 'support']);
    expect([...(r.idp.accounts.get(p.subject)?.roles ?? [])]).not.toContain('support');
  });

  it('a claim of an existing account gives console for the org, never support', async () => {
    r.idp.addAccount('sub-claim', { email: r.addr('ada@agency.test'), emailVerified: true });
    const inv = await existing({ support: true });
    expect((await post(r, '/claim-existing', challenge(inv.secret))).status).toBe(200);
    const roles = [...(r.idp.accounts.get('sub-claim')?.roles ?? [])];
    expect(roles).toContain('console');
    expect(roles).not.toContain('support');
    const sources = await claimSources(r.h.env.DB, 'sub-claim', r.h.clock.now());
    expect(sources.map((s) => Object.keys(s))).not.toContainEqual(
      expect.arrayContaining(['support']),
    );
  });

  it('alone is refused by the schema and by the service', async () => {
    const { res } = await send({ support: true });
    expect(res.status).toBe(422);
    expect(() => assertSupportSignsIn({ support: true, developer: false })).toThrow(
      expect.objectContaining({ code: 'PROVISION_SUPPORT_ALONE' }),
    );
    expect(() => assertSupportSignsIn({ support: true, developer: true })).not.toThrow();
  });
});

describe('the creator and the paired org invitation', () => {
  it('a demoted creator takes back a pending claim; the list shows it revoked', async () => {
    r.idp.addAccount('sub-demo', { email: r.addr('ada@agency.test'), emailVerified: true });
    const inv = await existing();
    expect((await post(r, '/claim-existing', challenge(inv.secret))).status).toBe(200);
    const now = r.h.clock.now();
    expect(await claimSources(r.h.env.DB, 'sub-demo', now)).toHaveLength(1);
    await run(r.h.env.DB, `UPDATE users SET last_roles = '["user"]' WHERE id = ?`, [inv.by.id]);
    expect(await claimSources(r.h.env.DB, 'sub-demo', now)).toHaveLength(0);
    expect(await stateOf(inv.id, await admin())).toBe('revoked');
  });

  for (const [what, set] of [
    ['revoked', 'revoked_at = ?'],
    ['expired', 'expires_at = ?'],
  ] as const)
    it(`an org invitation ${what} by the org fails the accept closed and lists as revoked`, async () => {
      const inv = await existing();
      const p = await signedIn(inv.secret);
      // The org's own revoke or resend ends the paired row; the guard is lifted to set an expiry directly.
      await withoutTrigger(r.h.env.DB, 'org_invitations_immutable', () =>
        run(
          r.h.env.DB,
          `UPDATE org_invitations SET ${set} WHERE id = (SELECT org_invitation_id FROM platform_invitations WHERE id = ?)`,
          [r.h.clock.now(), inv.id],
        ),
      );
      await expectProblem(
        await accept(inv.secret, p.session.headers),
        409,
        'PROVISION_ORG_INVITATION_ENDED',
      );
      expect(await grants(p.user.id)).toEqual([]);
      expect(await stateOf(inv.id, inv.by)).toBe('revoked');
    });
});

describe('sending', () => {
  it('two sends at once to one address leave one open invitation', async () => {
    const who = await admin();
    const body = { developer: true };
    const results = await Promise.all([
      send(body, 'twice@agency.test', who),
      send(body, 'twice@agency.test', who),
    ]);
    const codes = results.map((x) => x.res.status).sort();
    expect(codes).toEqual([201, 409]);
    const loser = results.find((x) => x.res.status === 409);
    await expectProblem(loser?.res as Response, 409, 'PLATFORM_INVITE_PENDING');
    const open = await rowsOf(
      r,
      'SELECT id FROM platform_invitations WHERE email = ? AND revoked_at IS NULL',
      [r.addr('twice@agency.test')],
    );
    expect(open).toHaveLength(1);
  });

  it('refuses a new org in the reserved personal- namespace', async () => {
    const { res } = await send({ org: { mode: 'new', name: 'Mine', slug: `personal-${slug()}` } });
    await expectProblem(res, 400, 'ORG_SLUG_RESERVED');
  });

  it('caps new orgs a day across every sender', async () => {
    await run(
      r.h.env.DB,
      `INSERT INTO counters (key, window_start, count) VALUES ('provision:neworg:day', ?, ?)
       ON CONFLICT (key, window_start) DO UPDATE SET count = excluded.count`,
      [provisionDayStart(r.h.clock.now()), PROVISION_NEW_ORGS_PER_DAY],
    );
    const { res } = await send({ org: { mode: 'new', name: 'Ada Co', slug: slug() } });
    await expectProblem(res, 429, 'PROVISION_RATE');
    const plain = await send({ developer: true }, 'other@agency.test');
    expect(plain.res.status).toBe(201);
    await run(r.h.env.DB, `DELETE FROM counters WHERE key = 'provision:neworg:day'`);
  });
});

describe('the accept batch closing check', () => {
  it('stops the batch when the membership is missing, and stays quiet when it lands', async () => {
    const s = slug();
    const inv = await sent({ org: { mode: 'new', name: 'Ada Co', slug: s } });
    const p = await signedIn(inv.secret);
    await run(
      r.h.env.DB,
      `CREATE TRIGGER test_skip BEFORE INSERT ON org_memberships BEGIN SELECT RAISE(IGNORE); END`,
    );
    expect((await accept(inv.secret, p.session.headers)).status).toBeGreaterThanOrEqual(400);
    await run(r.h.env.DB, 'DROP TRIGGER test_skip');
    expect(await rowsOf(r, 'SELECT id FROM orgs WHERE slug = ?', [s])).toEqual([]);
    expect(await grants(p.user.id)).toEqual([]);
    expect((await accept(inv.secret, p.session.headers)).status).toBe(200);
    expect(await rowsOf(r, 'SELECT id FROM orgs WHERE slug = ?', [s])).toHaveLength(1);
  });
});
