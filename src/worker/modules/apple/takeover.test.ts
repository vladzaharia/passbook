import { beforeAll, describe, expect, it } from 'vitest';
import { deviceToken } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import type { Pass } from '../passes/repo.ts';
import {
  acknowledgeBadgeMove,
  badgeMoveAcknowledgedAt,
  latestBadgeMove,
  unacknowledgedBadgeMove,
} from './repo-takeover.ts';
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

  it('leaves exactly one device when two register at once', async () => {
    const pass = await badgePass();
    await register(pass, dev('a'));
    await Promise.all([register(pass, dev('b')), register(pass, dev('c'))]);
    const left = await devicesOf(pass);
    expect(left).toHaveLength(1);
    const dropped = await all<{ device_id: string }>(
      kit.env.DB,
      'SELECT device_id FROM badge_device_supersedes WHERE pass_id = ?',
      [pass.id],
    );
    expect(dropped.map((d) => d.device_id).sort()).toEqual(
      [dev('a'), dev('b'), dev('c')].filter((d) => d !== left[0]).sort(),
    );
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

  it('records the holder acknowledging a move', async () => {
    const pass = await badgePass();
    expect(await badgeMoveAcknowledgedAt(kit.env.DB, pass.id)).toBeNull();
    await acknowledgeBadgeMove(kit.env.DB, pass.id, 500);
    await acknowledgeBadgeMove(kit.env.DB, pass.id, 300);
    expect(await badgeMoveAcknowledgedAt(kit.env.DB, pass.id)).toBe(500);
  });

  it('shows a move until the holder acknowledges it, and a later move again', async () => {
    const pass = await badgePass();
    const unseen = () => unacknowledgedBadgeMove(kit.env.DB, pass.orgId, pass.id);
    await register(pass, dev('a'));
    expect(await unseen()).toBeNull();
    await register(pass, dev('b'));
    const moved = await unseen();
    expect(moved).not.toBeNull();
    await acknowledgeBadgeMove(kit.env.DB, pass.id, kit.ctx.clock.now());
    expect(await unseen()).toBeNull();
    kit.clock.advance(60_000);
    await register(pass, dev('c'));
    expect(await unseen()).toBeGreaterThan(moved ?? 0);
  });
});
