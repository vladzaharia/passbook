import { beforeAll, describe, expect, it } from 'vitest';
import {
  assertNoLeakedGrants,
  makeOrg,
  makeUser,
  setLimit,
} from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { resumeVerifiedHolderAttachments } from '../holders/transfer-jobs.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { listMyPasses } from '../me/repo.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { requireApprovedRelease } from '../templates/releases.ts';
import { branchIds } from '../users/repo-user-passes.ts';
import { createPassIdempotent } from './create.ts';
import type { CreateParams } from './create-types.ts';

let kit: ScanKit;
let templateId: string;

beforeAll(async () => {
  kit = await setupScanKit();
  await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 1);
  templateId = await kit.scanTemplate('Walk-in', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

type Kiosk = Awaited<ReturnType<typeof pairKiosk>>;

async function epochOf(id: string): Promise<number> {
  const row = await first<{ credential_epoch: number }>(
    kit.env.DB,
    'SELECT credential_epoch FROM scanners WHERE id = ?',
    [id],
  );
  return row?.credential_epoch ?? 0;
}

async function params(k: Kiosk, over: Partial<CreateParams> = {}): Promise<CreateParams> {
  const mode = over.mode ?? 'live';
  const release = await requireApprovedRelease(kit.ctx, templateId, kit.org.id, mode, 'apple');
  return {
    orgId: kit.org.id,
    templateId,
    templateVersion: release.version,
    input: { memberName: 'Walk In' } as never,
    holderEmail: null,
    source: 'kiosk',
    mode,
    execution: { kind: 'kiosk', scannerId: k.id, credentialEpoch: await epochOf(k.id) },
    actor: { type: 'scanner', id: k.id },
    ...over,
  };
}

const passCount = async () =>
  (await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM passes'))?.n ?? 0;
const status = (p: Promise<unknown>) =>
  p.then(
    () => 0,
    (e: { status?: number }) => e.status ?? -1,
  );

/** A refusal: 401 (re-pair), 403 or 409 (mode mismatch), and no pass written. */
async function refused(p: CreateParams): Promise<void> {
  const before = await passCount();
  const s = await status(createPassIdempotent(kit.ctx, p, undefined));
  expect(await passCount()).toBe(before);
  expect([401, 403, 409]).toContain(s);
  await assertNoLeakedGrants(kit.env.DB);
}

describe('kiosk issuance kind', () => {
  it('issues as the device, with source kiosk in the event and the scanner as actor', async () => {
    const k = await pairKiosk(kit, templateId);
    await createPassIdempotent(kit.ctx, await params(k), kit.fx.ids.token(12));
    const events = await all<{ actor_type: string; actor_id: string; data: string }>(
      kit.env.DB,
      `SELECT e.actor_type, e.actor_id, e.data FROM pass_events e
       WHERE e.kind = 'pass.issued' AND e.actor_id = ?`,
      [k.id],
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actor_type: 'scanner', actor_id: k.id });
    expect(JSON.parse(events[0]?.data ?? '{}')).toMatchObject({ cause: 'create', source: 'kiosk' });
    const audit = await all<{ action: string; actor_type: string }>(
      kit.env.DB,
      `SELECT action, actor_type FROM audit_log WHERE action = 'pass.create' AND actor_id = ?`,
      [k.id],
    );
    expect(audit).toEqual([{ action: 'pass.create', actor_type: 'scanner' }]);
    await assertNoLeakedGrants(kit.env.DB);
  });

  it('refuses a paused kiosk', async () => {
    const k = await pairKiosk(kit, templateId);
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      kit.clock.now(),
      k.id,
    ]);
    await refused(await params(k));
  });

  it('refuses a revoked kiosk', async () => {
    const k = await pairKiosk(kit, templateId);
    const p = await params(k);
    await run(kit.env.DB, 'UPDATE scanners SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      k.id,
    ]);
    await refused(p);
  });

  it('refuses a stale credential epoch', async () => {
    const k = await pairKiosk(kit, templateId);
    const p = await params(k);
    await run(
      kit.env.DB,
      'UPDATE scanners SET credential_epoch = credential_epoch + 1 WHERE id = ?',
      [k.id],
    );
    await refused(p);
  });

  it('refuses a device that is not a kiosk', async () => {
    const door = await kit.scanner({ templateIds: [templateId] });
    await refused(await params(door));
    const customer = await kit.scanner({ deviceRole: 'customer', templateIds: [templateId] });
    await refused(await params(customer));
  });

  it('refuses a role changed after the call was built', async () => {
    const k = await pairKiosk(kit, templateId);
    const p = await params(k);
    await run(kit.env.DB, `UPDATE scanners SET device_role = 'scan' WHERE id = ?`, [k.id]);
    await refused(p);
  });

  it('refuses a kiosk of another org', async () => {
    const other = await makeOrg(kit.fx);
    const foreign = await kit.scanner({ orgId: other.id, deviceRole: 'kiosk' });
    await refused(await params(foreign));
  });

  it('refuses a kiosk of the other mode', async () => {
    const k = await pairKiosk(kit, templateId, {}, { mode: 'test' });
    await refused(await params(k));
  });

  it('refuses a mismatched actor, source or execution pairing', async () => {
    const k = await pairKiosk(kit, templateId);
    const other = await pairKiosk(kit, templateId);
    const base = await params(k);
    await refused({ ...base, actor: { type: 'scanner', id: other.id } });
    await refused({ ...base, actor: { type: 'system', id: k.id } });
    await refused({ ...base, source: 'manual' });
    await refused({ ...base, execution: { kind: 'system' } });
    await refused({ ...base, externalId: 'x' });
    await refused({ ...base, replacement: true });
    await refused({ ...base, brandId: 'b' });
    await refused({ ...base, externalRef: 'r' });
  });

  it('keeps the other kinds as they were', async () => {
    const k = await pairKiosk(kit, templateId);
    const base = await params(k);
    const { source: _s, execution: _e, actor: _a, ...rest } = base;
    const pass = await createPassIdempotent(
      jobCtxOf(kit),
      {
        ...rest,
        source: 'manual',
        execution: { kind: 'system' },
        actor: { type: 'system', id: null },
      },
      undefined,
    );
    const ev = await first<{ data: string; actor_type: string }>(
      kit.env.DB,
      `SELECT data, actor_type FROM pass_events WHERE kind = 'pass.issued' AND pass_id = ?`,
      [(pass as { id: string }).id],
    );
    expect(ev?.actor_type).toBe('system');
    expect(JSON.parse(ev?.data ?? '{}').source).toBeNull();
  });
});

describe('kiosk issuance and accounts', () => {
  it('never attaches to an account that owns the typed email, nor shows its holder', async () => {
    const k = await pairKiosk(kit, templateId);
    const user = await makeUser(kit.fx);
    await run(kit.env.DB, 'UPDATE users SET name = ? WHERE id = ?', ['Quentin Ownerton', user.id]);
    const created = await createPassIdempotent(
      kit.ctx,
      await params(k, { holderEmail: user.primaryEmail }),
      kit.fx.ids.token(12),
    );
    const row = await first<{ owner_user_id: string | null }>(
      kit.env.DB,
      'SELECT owner_user_id FROM passes WHERE id = ?',
      [(created as { id: string }).id],
    );
    expect(row?.owner_user_id).toBeNull();
    expect(JSON.stringify(created)).not.toContain('Quentin');
    const attached = await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'holder.attach' AND target_id = ?",
      [(created as { id: string }).id],
    );
    expect(attached?.n).toBe(0);
  });

  it('stays unattached through the minute sweep, My passes and the admin list', async () => {
    const k = await pairKiosk(kit, templateId);
    const user = await makeUser(kit.fx);
    const created = await createPassIdempotent(
      kit.ctx,
      await params(k, { holderEmail: user.primaryEmail }),
      kit.fx.ids.token(12),
    );
    const id = (created as { id: string }).id;
    const mark = await first(kit.env.DB, 'SELECT 1 FROM join_marks WHERE pass_id = ?', [id]);
    expect(mark).not.toBeNull();
    kit.clock.advance(1_000);
    await resumeVerifiedHolderAttachments(jobCtxOf(kit));
    const owner = () =>
      first<{ owner_user_id: string | null }>(
        kit.env.DB,
        'SELECT owner_user_id FROM passes WHERE id = ?',
        [id],
      );
    expect((await owner())?.owner_user_id).toBeNull();
    expect(
      (await branchIds(kit.env.DB, 'waiting', user.primaryEmail, '~', 50, user.id)).ids,
    ).not.toContain(id);
    await run(kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [id]);
    const mine = await listMyPasses(kit.env.DB, user.id, undefined, 50);
    expect(mine.map((p) => p.id)).not.toContain(id);
  });
});

describe('kiosk idempotency keys', () => {
  const idOf = (x: unknown) => (x as { id: string }).id;
  const keyRows = (key: string) =>
    all<{ key: string; resource_id: string }>(
      kit.env.DB,
      'SELECT key, resource_id FROM idempotency_keys WHERE org_id = ? AND key LIKE ?',
      [kit.org.id, `%${key}`],
    );

  it("never returns another principal's pass for the same key and body", async () => {
    const k = await pairKiosk(kit, templateId);
    const other = await pairKiosk(kit, templateId);
    const key = kit.fx.ids.token(12);
    const base = await params(k);
    const { source: _s, execution: _e, actor: _a, ...rest } = base;
    const tenantPass = await createPassIdempotent(
      jobCtxOf(kit),
      {
        ...rest,
        source: 'manual',
        execution: { kind: 'system' },
        actor: { type: 'system', id: null },
      },
      key,
    );
    const mine = await createPassIdempotent(kit.ctx, base, key);
    expect(idOf(mine)).not.toBe(idOf(tenantPass));
    const theirs = await createPassIdempotent(kit.ctx, await params(other), key);
    expect(idOf(theirs)).not.toBe(idOf(mine));
    // Its own retry still replays.
    expect(idOf(await createPassIdempotent(kit.ctx, base, key))).toBe(idOf(mine));
  });

  it("keeps the other kinds' stored key as sent, and namespaces the kiosk's", async () => {
    const k = await pairKiosk(kit, templateId);
    const key = kit.fx.ids.token(12);
    const base = await params(k);
    const { source: _s, execution: _e, actor: _a, ...rest } = base;
    await createPassIdempotent(
      jobCtxOf(kit),
      {
        ...rest,
        source: 'manual',
        execution: { kind: 'system' },
        actor: { type: 'system', id: null },
      },
      key,
    );
    await createPassIdempotent(kit.ctx, base, key);
    expect((await keyRows(key)).map((r) => r.key).sort()).toEqual(
      [key, `kiosk:${k.id}:${key}`].sort(),
    );
  });
});

describe('kiosk walk-in entitlement', () => {
  it('refuses a Live org without scanning.kioskWalkIn and allows the same org in Test', async () => {
    const live = await pairKiosk(kit, templateId);
    const test = await pairKiosk(kit, templateId, {}, { mode: 'test' });
    await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 0);
    try {
      await refused(await params(live));
      await createPassIdempotent(kit.ctx, await params(test, { mode: 'test' }), undefined);
      await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 1);
      await createPassIdempotent(kit.ctx, await params(live), undefined);
    } finally {
      await setLimit(kit.env.DB, kit.org.id, 'scanning.kioskWalkIn', 1);
    }
  });
});
