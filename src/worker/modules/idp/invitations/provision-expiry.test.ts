// A paired org invitation that runs out with its platform invitation is expired, not withdrawn; the daily caps
// count only attempts that go through; the duplicate-open guard is told apart from other malformed-JSON failures.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../../test/helpers/denial.ts';
import { makeSession, makeUser } from '../../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../../test/helpers/triggers.ts';
import { run } from '../../../platform/db.ts';
import { sha256Hex } from '../../../platform/ids.ts';
import { f } from '../../api-keys/test-kit.ts';
import {
  challenge,
  DAY,
  person,
  post,
  type Rig,
  rig,
  rowsOf,
  teardown,
} from './invitations-test-fixtures.ts';
import { platformInviteOf } from './platform-resolve.ts';
import { PROVISION_NEW_ORGS_PER_DAY, provisionDayStart } from './provision-org.ts';
import { platformByHash, secondOpen } from './repo-platform.ts';

let r: Rig;
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

/** A platform admin whose session outlasts the invitation's week. */
async function admin() {
  const user = await makeUser(f());
  const session = await makeSession(f(), {
    userId: user.id,
    roles: ['admin', 'user'],
    lifetimeMs: 30 * DAY,
  });
  return { id: user.id, headers: session.headers };
}

const URL = '/api/v1/platform/invitations';
let n = 0;

async function send(body: object, email = 'ada@agency.test') {
  const by = await admin();
  const res = await r.h.call(URL, {
    method: 'POST',
    headers: by.headers,
    json: { email: r.addr(email), name: 'Ada', ...body },
  });
  return { by, res };
}
async function existing() {
  const { by, res } = await send({
    org: { mode: 'existing', orgId: r.orgId, roles: ['pass_operator'] },
  });
  expect(res.status).toBe(201);
  const made = (await res.json()) as { id: string; link: string };
  return { by, id: made.id, secret: made.link.split('#')[1] as string };
}
const resolveState = async (secret: string) => {
  const now = r.h.clock.now();
  const row = await platformByHash(r.h.env.DB, await sha256Hex(secret), now);
  return row ? platformInviteOf(row, now)?.state : undefined;
};
const listState = async (id: string, by: Awaited<ReturnType<typeof admin>>) => {
  const res = await r.h.call(`${URL}?limit=50`, { headers: by.headers });
  const body = (await res.json()) as { items: { id: string; state: string }[] };
  return body.items.find((i) => i.id === id)?.state;
};
const orgInvite = (id: string) =>
  `(SELECT org_invitation_id FROM platform_invitations WHERE id = '${id}')`;

describe('an existing-org invitation that runs out', () => {
  it('is expired, can be resent and the resend accepts', async () => {
    const inv = await existing();
    r.h.clock.advance(8 * DAY + 1000);
    expect(await resolveState(inv.secret)).toBe('expired');
    expect(await listState(inv.id, inv.by)).toBe('expired');
    const fresh = await makeSession(f(), { userId: inv.by.id, roles: ['admin', 'user'] });
    const res = await r.h.call(`${URL}/${inv.id}/resend`, {
      method: 'POST',
      headers: fresh.headers,
    });
    expect(res.status).toBe(201);
    const next = (await res.json()) as { id: string; link: string };
    const secret = next.link.split('#')[1] as string;
    expect(await resolveState(secret)).toBe('pending');
    const open = await rowsOf(
      r,
      `SELECT id FROM org_invitations WHERE email = ? AND revoked_at IS NULL AND accepted_at IS NULL AND expires_at > ?`,
      [r.addr('ada@agency.test'), r.h.clock.now()],
    );
    expect(open).toHaveLength(1);
    const p = await person(r, 'ada@agency.test', ['user', 'developer', 'console', 'personal']);
    expect((await post(r, '/setup', challenge(secret))).status).toBe(200);
    const sid = [...r.idp.signups.keys()].at(-1) as string;
    r.idp.completeSignup(sid, p.subject, { email: r.addr('ada@agency.test'), emailVerified: true });
    expect((await post(r, '/accept', { token: secret }, p.session.headers)).status).toBe(200);
  });

  it('is revoked, and refuses, when the org revoked it', async () => {
    const inv = await existing();
    expect((await post(r, '/setup', challenge(inv.secret))).status).toBe(200);
    await withoutTrigger(r.h.env.DB, 'org_invitations_immutable', () =>
      run(r.h.env.DB, `UPDATE org_invitations SET revoked_at = ? WHERE id = ${orgInvite(inv.id)}`, [
        r.h.clock.now(),
      ]),
    );
    expect(await resolveState(inv.secret)).toBe('revoked');
    expect(await listState(inv.id, inv.by)).toBe('revoked');
    const p = await person(r, 'ada@agency.test', ['user', 'developer', 'console', 'personal']);
    await expectProblem(
      await post(r, '/accept', { token: inv.secret }, p.session.headers),
      409,
      'PROVISION_ORG_INVITATION_ENDED',
    );
  });
});

describe('the daily caps', () => {
  const counter = async () =>
    (await rowsOf(r, `SELECT count FROM counters WHERE key = 'provision:neworg:day'`))[0]?.count ??
    0;

  it('count a new org only once it passed the sender limits, and not a resend', async () => {
    const who = await admin();
    const org = () => ({ mode: 'new', name: 'Ada Co', slug: `ex-${++n}` });
    const post1 = (email: string, o: object) =>
      r.h.call(URL, {
        method: 'POST',
        headers: who.headers,
        json: { email: r.addr(email), name: 'Ada', org: o },
      });
    const first = await post1('o1@agency.test', org());
    expect(first.status).toBe(201);
    expect(await counter()).toBe(1);
    r.h.clock.advance(61_000);
    const made = (await first.json()) as { id: string };
    const res = await r.h.call(`${URL}/${made.id}/resend`, {
      method: 'POST',
      headers: who.headers,
    });
    expect(res.status).toBe(201);
    expect(await counter()).toBe(1);
    r.h.clock.advance(61_000);
    await run(r.h.env.DB, `UPDATE counters SET count = ? WHERE key = 'provision:neworg:day'`, [
      PROVISION_NEW_ORGS_PER_DAY - 1,
    ]);
    expect((await post1('o2@agency.test', org())).status).toBe(201);
    expect(await counter()).toBe(PROVISION_NEW_ORGS_PER_DAY);
    await expectProblem(await post1('o3@agency.test', org()), 429, 'PROVISION_RATE');
    expect(await counter()).toBe(PROVISION_NEW_ORGS_PER_DAY);
  });

  it('refuses at the ceiling without keeping the count, in the platform day', async () => {
    const start = provisionDayStart(r.h.clock.now());
    expect(start).not.toBe(r.h.clock.now() - (r.h.clock.now() % DAY));
    await run(
      r.h.env.DB,
      `INSERT INTO counters (key, window_start, count) VALUES ('provision:neworg:day', ?, ?)
       ON CONFLICT (key, window_start) DO UPDATE SET count = excluded.count`,
      [start, PROVISION_NEW_ORGS_PER_DAY],
    );
    const { res } = await send({ org: { mode: 'new', name: 'Ada Co', slug: `ex-${++n}` } });
    await expectProblem(res, 429, 'PROVISION_RATE');
    expect(await counter()).toBe(PROVISION_NEW_ORGS_PER_DAY);
  });
});

describe('secondOpen', () => {
  const malformed = new Error('D1_ERROR: malformed JSON');
  it('is the duplicate guard only when an open invitation exists to the address', async () => {
    const email = r.addr('dup@agency.test');
    const now = r.h.clock.now();
    expect(await secondOpen(r.h.env.DB, email, now, malformed)).toBe(false);
    expect((await send({ developer: true }, 'dup@agency.test')).res.status).toBe(201);
    expect(await secondOpen(r.h.env.DB, email, now, malformed)).toBe(true);
    expect(await secondOpen(r.h.env.DB, email, now, new Error('other'))).toBe(false);
  });
});
