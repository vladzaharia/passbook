import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { bump } from '../../platform/counters.ts';
import { all, first, run } from '../../platform/db.ts';
import { person, personalOrg } from './access-test-fixtures.ts';
import { drainIdp } from './jobs.ts';
import { markDirty } from './repo-dirty.ts';
import { insertGrant, revokeGrant } from './repo-role-grants.ts';
import { HOLD_CAP } from './run-env.ts';
import { ownerRemoves, passbookAdded, quietPerson, type Rig, rig } from './sync-test-fixtures.ts';

beforeEach(() => run(env.DB, 'DELETE FROM idp_dirty'));

const roles = (r: Rig, subject: string) => [...(r.fake.accounts.get(subject)?.roles ?? [])].sort();
const statusOf = async (orgId: string) =>
  (await first<{ status: string }>(env.DB, 'SELECT status FROM orgs WHERE id = ?', [orgId]))
    ?.status;
const grant = (r: Rig, userId: string) =>
  insertGrant(env.DB, {
    id: r.f.ids.id(),
    userId,
    role: 'personal',
    grantedBy: userId,
    now: r.f.clock.now(),
  });
const reasons = async (orgId: string) =>
  (
    await all<{ action: string; reason: string | null }>(
      env.DB,
      `SELECT action, json_extract(detail, '$.reason') AS reason FROM audit_log
       WHERE target_id = ? AND action LIKE 'org.%' ORDER BY id`,
      [orgId],
    )
  ).map((a) => `${a.action}:${a.reason}`);

async function granted(r: Rig) {
  const p = await quietPerson(r);
  const org = await personalOrg(r.f, p);
  await grant(r, p.id);
  passbookAdded(r, p.subject, []);
  await markDirty(env.DB, p.subject);
  await drainIdp(r.ctx);
  return { p, org };
}

const revoke = (r: Rig, userId: string) =>
  revokeGrant(env.DB, { userId, role: 'personal', by: userId, now: r.f.clock.now() });

describe('drain: personal role', () => {
  it('adds the group for a grant and leaves the org active; a dry run only ledgers', async () => {
    const dry = await rig({ mode: 'dry_run' });
    const q = await quietPerson(dry);
    const qOrg = await personalOrg(dry.f, q);
    await grant(dry, q.id);
    dry.fake.addAccount(q.subject, { class: 'linked' });
    await markDirty(env.DB, q.subject);
    await drainIdp(dry.ctx);
    expect(roles(dry, q.subject)).toEqual([]);
    expect(await statusOf(qOrg)).toBe('active');

    const r = await rig();
    const { p, org } = await granted(r);
    expect(roles(r, p.subject)).toEqual(['personal']);
    expect(await statusOf(org)).toBe('active');
  });

  it('suspends the org with the lapse reason when the grant is revoked', async () => {
    const r = await rig();
    const { p, org } = await granted(r);
    await revoke(r, p.id);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual([]);
    expect(await statusOf(org)).toBe('suspended');
    expect(await reasons(org)).toEqual(['org.suspend:personal.lapsed']);
  });

  it('suspends the org when the owner removes the group in Polaris ID', async () => {
    const r = await rig();
    const { p, org } = await granted(r);
    ownerRemoves(r, p.subject, 'personal');
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await statusOf(org)).toBe('suspended');
    expect(await reasons(org)).toEqual(['org.suspend:personal.lapsed']);
  });

  it('suspends nothing in a dry run', async () => {
    const r = await rig({ mode: 'dry_run' });
    const p = await quietPerson(r);
    const org = await personalOrg(r.f, p);
    r.fake.addAccount(p.subject, { class: 'linked' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await statusOf(org)).toBe('active');
  });

  it('skips a platform admin', async () => {
    const r = await rig();
    const p = await person(r.f, { lastRoles: ['admin', 'user'] });
    const org = await personalOrg(r.f, p);
    r.fake.addAccount(p.subject, { class: 'linked' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await statusOf(org)).toBe('active');
  });

  it('suspends the org of a demoted admin who holds no grant', async () => {
    const r = await rig();
    const p = await person(r.f, { lastRoles: ['user'] });
    const org = await personalOrg(r.f, p);
    r.fake.addAccount(p.subject, { class: 'linked' });
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await statusOf(org)).toBe('suspended');
  });

  it('leaves an external addition alone and does not reactivate a lapsed org on it', async () => {
    const r = await rig();
    const p = await quietPerson(r);
    const org = await personalOrg(r.f, p);
    r.fake.addAccount(p.subject, { class: 'linked' });
    r.fake.accounts.get(p.subject)?.roles.add('personal');
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['personal']);
    expect(await statusOf(org)).toBe('active');
    await run(env.DB, `UPDATE orgs SET status = 'suspended' WHERE id = ?`, [org]);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['personal']);
    expect(await statusOf(org)).toBe('suspended');
  });

  it('reactivates a lapsed org on re-grant, not one an admin suspended or one closed', async () => {
    const r = await rig();
    const { p, org } = await granted(r);
    await revoke(r, p.id);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await statusOf(org)).toBe('suspended');
    await grant(r, p.id);
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(roles(r, p.subject)).toEqual(['personal']);
    expect(await statusOf(org)).toBe('active');
    expect(await reasons(org)).toEqual([
      'org.suspend:personal.lapsed',
      'org.reactivate:personal.regranted',
    ]);

    const r2 = await rig();
    const a = await granted(r2);
    await run(env.DB, `UPDATE orgs SET status = 'suspended' WHERE id = ?`, [a.org]);
    await run(
      env.DB,
      `INSERT INTO audit_log (at, org_id, action, target_type, target_id, actor_type, detail)
       VALUES (?, ?, 'org.suspend', 'org', ?, 'user', '{"reason":"abuse"}')`,
      [r2.f.clock.now(), a.org, a.org],
    );
    await revoke(r2, a.p.id);
    await markDirty(env.DB, a.p.subject);
    await drainIdp(r2.ctx);
    await grant(r2, a.p.id);
    await markDirty(env.DB, a.p.subject);
    await drainIdp(r2.ctx);
    expect(await statusOf(a.org)).toBe('suspended');
  });

  it('does not suspend when the hold cap keeps the removal as a report', async () => {
    const r = await rig();
    const { p, org } = await granted(r);
    const hour = Math.floor(r.f.clock.now() / 3_600_000);
    await bump(env.DB, `idp:holds:${hour}`, hour * 3_600_000, HOLD_CAP);
    ownerRemoves(r, p.subject, 'personal');
    await markDirty(env.DB, p.subject);
    await drainIdp(r.ctx);
    expect(await statusOf(org)).toBe('active');
  });
});
