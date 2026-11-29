import { describe, expect, it } from 'vitest';
import type { Channel } from '../../../shared/contracts/channels.ts';
import { handleEntitlementApply, onEntitlementsChanged } from './entitlement-apply.ts';
import { type Job, legacy, planKit } from './plan-apply-test-fixtures.ts';

/** The plan key that gates each channel, and what a plan without it holds. */
const GATED = [
  { channel: 'google', key: 'wallet.google', off: 0 },
  { channel: 'samsung', key: 'wallet.samsung', off: 0 },
  { channel: 'paper', key: 'print', off: 0 },
  { channel: 'nfc', key: 'nfc', off: 'off' },
] as const satisfies readonly { channel: Channel; key: string; off: number | string }[];

describe.each(GATED)('$channel turning off at plan level', ({ channel, key, off }) => {
  async function kit() {
    const k = await planKit();
    const { t } = k;
    const holder = t.ids[0] as string;
    const at = t.kit.clock.now();
    for (const c of ['apple', channel])
      await t.db
        .prepare(
          'INSERT INTO pass_channel_copies (pass_id, org_id, mode, channel, copy_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind(holder, t.orgId, 'live', c, at)
        .run();
    await t.db
      .prepare(
        `INSERT INTO pass_prints (id, pass_id, org_id, mode, print_code_hash, roster_hash, generation, created_by, created_at)
         VALUES (?, ?, ?, 'live', ?, ?, 1, 'test', ?)`,
      )
      .bind(
        `print-${holder}`,
        holder,
        t.orgId,
        holder
          .replace(/[^0-9a-f]/g, '0')
          .padEnd(64, 'a')
          .slice(0, 64),
        'b'.repeat(32),
        at,
      )
      .run();
    const held = async () => ({
      copies: await t.count(
        'SELECT COUNT(*) AS n FROM pass_channel_copies WHERE pass_id = ? AND copy_at = ?',
        holder,
        at,
      ),
      retired: await t.count(
        'SELECT COUNT(*) AS n FROM pass_channels WHERE retired_at IS NOT NULL AND pass_id = ?',
        holder,
      ),
      activePrints: await t.count(
        "SELECT COUNT(*) AS n FROM pass_prints WHERE pass_id = ? AND status = 'active'",
        holder,
      ),
      active: await t.count(
        "SELECT COUNT(*) AS n FROM passes WHERE id = ? AND status = 'active' AND deleted_at IS NULL",
        holder,
      ),
    });
    const plan = (value: number | string | null) =>
      value === null
        ? t.db.prepare('DELETE FROM org_entitlement_overrides WHERE org_id = ?').bind(t.orgId).run()
        : t.db
            .prepare(
              'INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, 1)',
            )
            .bind(t.orgId, key, JSON.stringify(value))
            .run();
    let revision = 10;
    const move = async (from: typeof legacy, to: typeof legacy) => {
      const before = k.jobs().length;
      await onEntitlementsChanged(k.ctx, t.orgId, from, to, 'platform:test', ++revision);
      const job = k.jobs().at(before) as Job;
      await handleEntitlementApply(job, k.ctx);
      const run = (await t.runs()).find((r) => r.state === 'pending');
      if (run) await t.work(run.id as string).done;
      t.kit.clock.advance(60_000);
    };
    const newPass = async () => (await t.kit.datedPass({})).id;
    return { ...k, holder, held, plan, move, newPass };
  }

  it('leaves held copies, prints and passes untouched', async () => {
    const k = await kit();
    const before = await k.held();
    expect(before).toMatchObject({ copies: 2, retired: 0, activePrints: 1, active: 1 });
    await k.plan(off);
    await k.move(legacy, { ...legacy, [key]: off });
    expect(await k.held()).toEqual(before);
    expect(k.t.bumpsQueued()).toBe(0);
  });

  it('does not offer it to a pass issued afterwards', async () => {
    const k = await kit();
    await k.plan(off);
    await k.move(legacy, { ...legacy, [key]: off });
    const fresh = await k.effective(await k.newPass());
    expect(fresh[channel]?.on).toBe(false);
    expect(fresh[channel]).toMatchObject({ source: 'platform' });
  });

  it('offers it again when the plan turns it back on, held copies still untouched', async () => {
    const k = await kit();
    const before = await k.held();
    await k.plan(off);
    await k.move(legacy, { ...legacy, [key]: off });
    await k.plan(null);
    await k.move({ ...legacy, [key]: off }, legacy);
    const fresh = await k.effective(await k.newPass());
    expect(fresh[channel]?.reason).not.toBe('not_included');
    if (channel === 'paper' || channel === 'nfc') expect(fresh[channel]?.on).toBe(true);
    expect(await k.held()).toEqual(before);
  });
});
