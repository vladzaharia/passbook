import { beforeAll, describe, expect, it } from 'vitest';
import { deviceToken } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import type { Pass } from '../passes/repo.ts';
import { latestBadgeMove, unacknowledgedBadgeMove } from './repo-takeover.ts';
import { registerDevice } from './service.ts';

const TYPE = 'pass.im.plrs.wallet';
const tok = (c: string) => c.repeat(64);
const dev = (c: string) => c.repeat(32);
let kit: Kit;
beforeAll(async () => {
  kit = await setupKit();
});

/** A pass linked as an active staff badge. */
async function badgePass(input?: { holderEmail?: string }): Promise<Pass> {
  const pass = await kit.pass(input);
  const staff = kit.fx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO scan_staff (id, org_id, name, role, pin_hash, pin_set_at, created_at, updated_at)
     VALUES (?, ?, ?, 'door', 'x', 1, 1, 1)`,
    [staff, pass.orgId, `Staff ${staff}`],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_at) VALUES (?, ?, ?, ?, ?, 1)`,
    [kit.fx.ids.id(), pass.orgId, staff, pass.id, pass.mode],
  );
  return pass;
}

const register = (pass: Pass, device: string, push = tok('a')) =>
  registerDevice(kit.ctx, {
    deviceId: device,
    passTypeId: TYPE,
    serial: pass.serial,
    authorization: `ApplePass ${deviceToken(pass)}`,
    pushToken: push,
  });
const devicesOf = async (pass: Pass) =>
  (
    await all<{ device_id: string }>(
      kit.env.DB,
      'SELECT device_id FROM registrations WHERE pass_id = ? ORDER BY device_id',
      [pass.id],
    )
  ).map((r) => r.device_id);

describe('badge pass takeover', () => {
  it('keeps one device on a badge, and the last registration wins', async () => {
    const pass = await badgePass();
    await register(pass, dev('a'));
    await register(pass, dev('b'));
    expect(await devicesOf(pass)).toEqual([dev('b')]);
    expect(await latestBadgeMove(kit.env.DB, pass.orgId, pass.id)).not.toBeNull();
  });

  it('leaves an ordinary pass with every device', async () => {
    const pass = await kit.pass();
    await register(pass, dev('a'));
    await register(pass, dev('b'));
    expect(await devicesOf(pass)).toEqual([dev('a'), dev('b')]);
  });

  it('refuses a displaced device that registers again', async () => {
    const pass = await badgePass();
    await register(pass, dev('a'));
    await register(pass, dev('b'));
    await expect(register(pass, dev('a'))).rejects.toMatchObject({ status: 401 });
    expect(await devicesOf(pass)).toEqual([dev('b')]);
  });

  it('lets a displaced device back once the badge is relinked', async () => {
    const pass = await badgePass();
    await register(pass, dev('a'));
    await register(pass, dev('b'));
    await run(
      kit.env.DB,
      "UPDATE scan_staff_badges SET ended_at = 2, end_cause = 'unlinked' WHERE pass_id = ? AND ended_at IS NULL",
      [pass.id],
    );
    await register(pass, dev('a'));
    expect(await devicesOf(pass)).toEqual([dev('a'), dev('b')]);
  });

  /** Registers the racers together; each is either kept or refused with a retryable 503, and exactly one is refused. */
  async function race(pass: Pass, racers: string[]) {
    const outcomes = await Promise.allSettled(racers.map((d) => register(pass, d)));
    const refused = racers.filter((_, i) => outcomes[i]?.status === 'rejected');
    for (const o of outcomes)
      if (o.status === 'rejected')
        expect(o.reason).toMatchObject({
          status: 503,
          code: 'APPLE_REGISTRATION_RACE',
          headers: { 'retry-after': '5' },
        });
    expect(refused).toHaveLength(1);
    return refused;
  }
  const supersededOf = async (pass: Pass) =>
    (
      await all<{ device_id: string }>(
        kit.env.DB,
        'SELECT device_id FROM badge_device_supersedes WHERE pass_id = ? ORDER BY device_id',
        [pass.id],
      )
    ).map((d) => d.device_id);

  it('leaves exactly one device when two register at once', async () => {
    const pass = await badgePass();
    await register(pass, dev('a'));
    const racers = [dev('b'), dev('c')];
    const refused = await race(pass, racers);
    const left = await devicesOf(pass);
    expect(left).toEqual(racers.filter((d) => !refused.includes(d)));
    // The loser never held the pass, so only the displaced device is recorded.
    expect(await supersededOf(pass)).toEqual([dev('a')]);
  });

  it('keeps one device when the first two registrations race', async () => {
    const pass = await badgePass();
    const racers = [dev('b'), dev('c')];
    const refused = await race(pass, racers);
    expect(await devicesOf(pass)).toEqual(racers.filter((d) => !refused.includes(d)));
    expect(await supersededOf(pass)).toEqual([]);
  });

  it('refuses a takeover while the org is suspended', async () => {
    const pass = await badgePass();
    await register(pass, dev('a'));
    await run(kit.env.DB, "UPDATE orgs SET status = 'suspended' WHERE id = ?", [pass.orgId]);
    try {
      await expect(register(pass, dev('b'))).rejects.toMatchObject({ status: 401 });
    } finally {
      await run(kit.env.DB, "UPDATE orgs SET status = 'active' WHERE id = ?", [pass.orgId]);
    }
    expect(await devicesOf(pass)).toEqual([dev('a')]);
    expect(await supersededOf(pass)).toEqual([]);
  });

  it('tells the holder at most once an hour', async () => {
    const holder = `badge-${kit.fx.ids.id()}@holder.test`;
    const pass = await badgePass({ holderEmail: holder });
    const mail: string[] = [];
    const send = async (m: { to: string }) => {
      mail.push(m.to);
      return { messageId: `m-${mail.length}` };
    };
    Object.assign(kit.env, { EMAIL: { send } as unknown as AppEnv['EMAIL'] });
    const toHolder = () => mail.filter((to) => to === holder).length;
    await register(pass, dev('a'));
    await register(pass, dev('b'));
    expect(toHolder()).toBe(1);
    const first1 = await latestBadgeMove(kit.env.DB, pass.orgId, pass.id);
    kit.clock.advance(60_000);
    await register(pass, dev('c'));
    expect(toHolder()).toBe(1);
    expect(await latestBadgeMove(kit.env.DB, pass.orgId, pass.id)).toBeGreaterThan(first1 ?? 0);
    kit.clock.advance(3_600_000);
    await register(pass, dev('d'));
    expect(toHolder()).toBe(2);
  });

  it('shows a move until the holder acknowledges it, and a later move again', async () => {
    const pass = await badgePass();
    const unseen = () => unacknowledgedBadgeMove(kit.env.DB, pass.orgId, pass.id);
    await register(pass, dev('a'));
    expect(await unseen()).toBeNull();
    await register(pass, dev('b'));
    const moved = await unseen();
    expect(moved).not.toBeNull();
    // No production writer yet: BL15's acknowledge route adds it as a grant.
    await run(kit.env.DB, 'INSERT INTO badge_move_acks (pass_id, acknowledged_at) VALUES (?, ?)', [
      pass.id,
      kit.ctx.clock.now(),
    ]);
    expect(await unseen()).toBeNull();
    kit.clock.advance(60_000);
    await register(pass, dev('c'));
    expect(await unseen()).toBeGreaterThan(moved ?? 0);
  });
});
