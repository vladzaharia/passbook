import { afterEach, describe, expect, it } from 'vitest';
import type { Channel } from '../../../shared/contracts/channels.ts';
import { all, run } from '../../platform/db.ts';
import { setWalletProvidersEnabledForTest } from '../wallet-providers/provider-policy.ts';
import { handleEntitlementApply, onEntitlementsChanged } from './entitlement-apply.ts';
import { sweepEntitlementJournal } from './entitlement-sweep.ts';
import { type Job, legacy, planKit } from './plan-apply-test-fixtures.ts';

/** The plan key that gates each channel, and what a plan without it holds. */
const GATED = [
  { channel: 'google', key: 'wallet.google', off: 0 },
  { channel: 'samsung', key: 'wallet.samsung', off: 0 },
  { channel: 'paper', key: 'print', off: 0 },
  { channel: 'nfc', key: 'nfc', off: 'off' },
] as const satisfies readonly { channel: Channel; key: string; off: number | string }[];

const restores: (() => void)[] = [];
afterEach(() => {
  for (const r of restores.splice(0)) r();
});

describe.each(GATED)('$channel turning off at plan level', ({ channel, key, off }) => {
  async function kit() {
    const k = await planKit();
    const { t } = k;
    // Google and Samsung are dark in RELEASE: open them and enrol the org, so the plan is the only gate.
    if (channel === 'google' || channel === 'samsung') {
      restores.push(setWalletProvidersEnabledForTest(true));
      // The enrolment triggers refuse an enabled row with no verified source; this test needs only the gate's read.
      for (const { name } of await all<{ name: string }>(
        t.db,
        "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'wallet_provider_accounts'",
      ))
        await run(t.db, `DROP TRIGGER ${name}`);
      for (const mode of ['live', 'test'])
        await run(
          t.db,
          'INSERT OR REPLACE INTO wallet_provider_accounts (id, org_id, mode, provider, created_at, updated_at, enabled_at) VALUES (?, ?, ?, ?, 1, 1, 1)',
          [`acct-${channel}-${mode}`, t.orgId, mode, channel],
        );
    }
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
      // A reissue would void generation 1 and add generation 2, leaving one active print.
      printRows: await t.count(
        'SELECT COUNT(*) AS n FROM pass_prints WHERE pass_id = ? AND generation = 1',
        holder,
      ),
      printTotal: await t.count('SELECT COUNT(*) AS n FROM pass_prints WHERE pass_id = ?', holder),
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
      expect(run, 'the plan change opens an apply run').toBeDefined();
      await t.work(run?.id as string).done;
      t.kit.clock.advance(60_000);
    };
    const newPass = async () => (await t.kit.datedPass({})).id;
    // The plan write committed and its job was lost: the audit row and the org revision are all that is left.
    const loseJob = async (from: typeof legacy) => {
      const at = t.kit.clock.now();
      const version = 50;
      await run(t.db, 'UPDATE org_entitlements SET revision = ?, updated_at = ? WHERE org_id = ?', [
        version,
        at,
        t.orgId,
      ]);
      await run(
        t.db,
        `INSERT INTO audit_log (at, org_id, actor_type, action, target_type, target_id, detail)
         VALUES (?, ?, 'system', 'org.entitlements_update', 'org', ?, ?)`,
        [
          at,
          t.orgId,
          t.orgId,
          JSON.stringify({ version, changes: { [key]: { from: from[key], to: off } } }),
        ],
      );
      t.kit.clock.advance(180_000);
    };
    return { ...k, holder, held, plan, move, newPass, loseJob };
  }

  it('leaves held copies, prints and passes untouched', async () => {
    const k = await kit();
    const before = await k.held();
    expect(before).toMatchObject({
      copies: 2,
      retired: 0,
      activePrints: 1,
      printRows: 1,
      printTotal: 1,
      active: 1,
    });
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
    expect(fresh[channel]).toEqual({ on: false, source: 'platform', reason: 'not_included' });
  });

  it('offers it again when the plan turns it back on, held copies still untouched', async () => {
    const k = await kit();
    const before = await k.held();
    await k.plan(off);
    await k.move(legacy, { ...legacy, [key]: off });
    await k.plan(null);
    await k.move({ ...legacy, [key]: off }, legacy);
    const fresh = await k.effective(await k.newPass());
    // The wallet providers pass the plan, release and enrolment, then stop at the template: it has no design here.
    if (channel === 'google' || channel === 'samsung')
      expect(fresh[channel]).toEqual({ on: false, source: 'template', reason: 'no_design' });
    else expect(fresh[channel]).toMatchObject({ on: true });
    // With no design the template retires the provider copy once the plan stops holding it: that is not the plan.
    const providerNoDesign = channel === 'google' || channel === 'samsung';
    expect(await k.held()).toEqual({ ...before, retired: providerNoDesign ? 1 : 0 });
    expect(k.t.bumpsQueued()).toBe(0);
  });

  it('keeps held copies when the sweep queues a lost plan-off again', async () => {
    const k = await kit();
    const before = await k.held();
    await k.plan(off);
    await k.loseJob(legacy);
    const sent = k.jobs().length;
    await sweepEntitlementJournal(k.ctx);
    expect(k.jobs()).toHaveLength(sent + 1);
    await handleEntitlementApply(k.jobs().at(-1) as Job, k.ctx);
    const pending = (await k.t.runs()).find((r) => r.state === 'pending');
    expect(pending).toBeDefined();
    await k.t.work(pending?.id as string).done;
    expect(await k.held()).toEqual(before);
    expect(k.t.bumpsQueued()).toBe(0);
  });
});
