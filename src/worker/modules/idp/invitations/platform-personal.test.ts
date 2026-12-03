import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../../test/helpers/denial.ts';
import { makeApiKey } from '../../../../../test/helpers/index.ts';
import { CreatePlatformInvitationSchema } from '../../../../shared/contracts/platform-invitations.ts';
import { run } from '../../../platform/db.ts';
import { f } from '../../api-keys/test-kit.ts';
import {
  challenge,
  DAY,
  oneOf,
  person,
  post,
  type Rig,
  rig,
  rowsOf,
  teardown,
} from './invitations-test-fixtures.ts';
import { admin, platformInvite } from './platform-test-fixtures.ts';

let r: Rig;
beforeEach(async () => {
  r = await rig();
});
afterEach(teardown);

const URL = '/api/v1/platform/invitations';
const create = (headers: Record<string, string>, json: object) =>
  r.h.call(URL, { method: 'POST', headers, json });
const accept = (secret: string, headers: Record<string, string>) =>
  post(r, '/accept', { token: secret }, headers);
const grants = (userId: string) =>
  rowsOf(
    r,
    'SELECT role FROM platform_role_grants WHERE user_id = ? AND revoked_at IS NULL ORDER BY role',
    [userId],
  );
const signUp = async (secret: string, subject: string, email: string) => {
  expect((await post(r, '/setup', challenge(secret))).status).toBe(200);
  const id = [...r.idp.signups.keys()].at(-1) as string;
  r.idp.completeSignup(id, subject, { email, emailVerified: true });
};
describe('the create contract', () => {
  const base = { email: 'a@b.test', groups: [] as string[] };
  it('accepts personal only with developer or an org, on by default with developer', () => {
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, developer: true }).data?.personal,
    ).toBe(true);
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, developer: true, personal: true })
        .success,
    ).toBe(true);
    expect(
      CreatePlatformInvitationSchema.safeParse({ ...base, groups: ['x'], personal: true }).success,
    ).toBe(false);
  });
});

describe('POST /platform/invitations with personal', () => {
  it('is stored and listed when a platform admin creates it', async () => {
    const who = await admin();
    const res = await create(who.headers, {
      email: r.addr('a@agency.test'),
      developer: true,
      personal: true,
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { id: string; personal: boolean };
    expect(body.personal).toBe(true);
    expect(
      await oneOf(r, 'SELECT personal FROM platform_invitations WHERE id = ?', [body.id]),
    ).toEqual({
      personal: 1,
    });
    const listed = (await (await r.h.call(URL, { headers: who.headers })).json()) as {
      items: { id: string; personal: boolean }[];
    };
    expect(listed.items.find((i) => i.id === body.id)?.personal).toBe(true);
  });

  it('is refused without developer', async () => {
    const who = await admin();
    await expectProblem(
      await create(who.headers, { email: r.addr('a@agency.test'), groups: [], personal: true }),
      422,
      'VALIDATION',
    );
  });

  it('creating any platform invitation is person-only: a platform key holding platform:users gets PERSON_REQUIRED, personal or not', async () => {
    const key = await makeApiKey(f(), {
      orgId: null,
      kind: 'platform',
      scopes: ['platform:users'],
      expiresAt: r.h.clock.now() + 30 * DAY,
      ipAllow: ['198.51.100.0/24'],
    });
    const headers = { ...key.headers, 'cf-connecting-ip': '198.51.100.7' };
    for (const personal of [true, false])
      await expectProblem(
        await create(headers, { email: r.addr('b@agency.test'), developer: true, personal }),
        403,
        'PERSON_REQUIRED',
      );
    expect(
      await rowsOf(r, 'SELECT id FROM platform_invitations WHERE email = ?', [
        r.addr('b@agency.test'),
      ]),
    ).toEqual([]);
  });

  it('replays an Idempotency-Key as for developer', async () => {
    const who = await admin();
    const headers = { ...who.headers, 'idempotency-key': 'p-1' };
    const body = { email: r.addr('a@agency.test'), developer: true, personal: true };
    const one = (await (await create(headers, body)).json()) as { id: string };
    const two = await create(headers, body);
    expect(two.headers.get('Idempotent-Replayed')).toBe('true');
    expect((await two.json()) as { id: string; personal: boolean }).toMatchObject({
      id: one.id,
      personal: true,
    });
  });

  it('keeps personal on a resend', async () => {
    const who = await admin();
    const made = (await (
      await create(who.headers, { email: r.addr('a@agency.test'), developer: true, personal: true })
    ).json()) as { id: string };
    const again = (await (
      await r.h.call(`${URL}/${made.id}/resend`, { method: 'POST', headers: who.headers })
    ).json()) as { personal: boolean };
    expect(again.personal).toBe(true);
  });
});

describe('accepting a personal invitation', () => {
  it('writes the developer and personal grants once, and answers refresh while the session lacks the role', async () => {
    const invite = await platformInvite(r, 'guest@agency.test', {
      developer: true,
      personal: true,
    });
    const p = await person(r, 'guest@agency.test', ['user', 'developer']);
    await signUp(invite.secret, p.subject, invite.email);
    // The signup token carried neither role.
    expect(await grants(p.user.id)).toEqual([]);
    const res = await accept(invite.secret, p.session.headers);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ outcome: 'refresh', kind: 'platform' });
    expect(await grants(p.user.id)).toEqual([{ role: 'developer' }, { role: 'personal' }]);
    await accept(invite.secret, p.session.headers);
    expect(await grants(p.user.id)).toEqual([{ role: 'developer' }, { role: 'personal' }]);
  });

  it('a user who already holds a live personal grant ends with exactly one', async () => {
    const invite = await platformInvite(r, 'guest@agency.test', {
      developer: true,
      personal: true,
    });
    const p = await person(r, 'guest@agency.test', ['user', 'developer']);
    await run(
      r.h.env.DB,
      `INSERT INTO platform_role_grants (id, user_id, role, granted_by, created_at)
       VALUES (?, ?, 'personal', ?, ?)`,
      [f().ids.id(), p.user.id, p.user.id, r.h.clock.now()],
    );
    await signUp(invite.secret, p.subject, invite.email);
    expect((await accept(invite.secret, p.session.headers)).status).toBe(200);
    expect(await grants(p.user.id)).toEqual([{ role: 'developer' }, { role: 'personal' }]);
  });

  it('the signup token carries developer at most, never the personal group', async () => {
    const invite = await platformInvite(r, 'guest@agency.test', {
      developer: true,
      personal: true,
    });
    expect((await post(r, '/setup', challenge(invite.secret))).status).toBe(200);
    const tokens = [...r.idp.signups.values()];
    expect(tokens).toHaveLength(1);
    for (const token of tokens) {
      expect(token.targets.filter((t) => t !== 'developer')).toEqual([]);
      expect(JSON.stringify(token)).not.toMatch(/personal/);
    }
  });

  it('a developer-only invitation writes no personal grant', async () => {
    const invite = await platformInvite(r, 'guest@agency.test', { developer: true });
    const p = await person(r, 'guest@agency.test', ['user', 'developer']);
    await signUp(invite.secret, p.subject, invite.email);
    await accept(invite.secret, p.session.headers);
    expect(await grants(p.user.id)).toEqual([{ role: 'developer' }]);
  });

  it('a forwarded link accepted by another address writes no grant', async () => {
    const invite = await platformInvite(r, 'guest@agency.test', {
      developer: true,
      personal: true,
    });
    const stranger = await person(r, 'stranger@else.test', ['user', 'developer']);
    await expectProblem(
      await accept(invite.secret, stranger.session.headers),
      403,
      'INVITATION_EMAIL_MISMATCH',
    );
    expect(await grants(stranger.user.id)).toEqual([]);
  });

  it('a withdrawn invitation leaves no grant', async () => {
    const who = await admin();
    const made = (await (
      await create(who.headers, { email: r.addr('g@agency.test'), developer: true, personal: true })
    ).json()) as { id: string; link: string };
    expect(
      (await r.h.call(`${URL}/${made.id}`, { method: 'DELETE', headers: who.headers })).status,
    ).toBe(200);
    const p = await person(r, 'g@agency.test', ['user', 'developer']);
    await expectProblem(
      await accept(made.link.split('#')[1] as string, p.session.headers),
      400,
      'INVITATION_INVALID',
    );
    expect(await grants(p.user.id)).toEqual([]);
  });

  it('an expired invitation leaves no grant', async () => {
    const invite = await platformInvite(r, 'guest@agency.test', {
      developer: true,
      personal: true,
      expiresIn: -2 * 86_400_000,
    });
    const p = await person(r, 'guest@agency.test', ['user', 'developer']);
    await expectProblem(await accept(invite.secret, p.session.headers), 400, 'INVITATION_INVALID');
    expect(await grants(p.user.id)).toEqual([]);
  });
});
