import { beforeEach, describe, expect, it } from 'vitest';
import { jobGrant } from '../../platform/authority.ts';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import { startCredentialTransfer } from '../passes/credential-transfer.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { swapGuestRow } from '../quad-codes/repo-guest.ts';
import { planGuestQuad } from '../quad-codes/service.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { mintGuest } from './guest-test-fixtures.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let tpl: string;
let kiosk: Record<string, string>;
const system = { type: 'system', id: null } as const;

beforeEach(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
  kiosk = (
    await pairKiosk(kit, tpl, {
      entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
    })
  ).headers;
});

const screenOf = async (code: string) =>
  ((await (await kit.post(kiosk, '/kiosk/code', { code })).json()) as { screen: string }).screen;
const live = (passId: string) =>
  all<{ gen: number }>(
    kit.env.DB,
    "SELECT gen FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' AND retired_at IS NULL",
    [passId],
  );

async function issue() {
  const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
  return { pass, code: await mintGuest(kit, pass, kit.clock.now() + 86_400_000) };
}

describe('guest code rotation', () => {
  it('a transfer moves the guest code on: the previous holder gets the miss, the new holder is found', async () => {
    const { pass, code } = await issue();
    expect(await screenOf(code)).toBe('choose');
    const expected = await getHolderPass(kit.env.DB, pass.id, null);
    if (!expected) throw new Error('Missing holder source');
    const result = await startCredentialTransfer(
      jobCtxOf(kit),
      system,
      pass.id,
      { holderEmail: 'next@example.test', ownerUserId: null },
      null,
      { kind: 'tenant-holder', expected },
    );
    expect(result.state).toBe('completed');
    const next = await guestTextOfPass(kit.ctx, { id: pass.id, orgId: pass.orgId });
    expect(next).not.toBeNull();
    expect(next).not.toBe(code);
    expect(await live(pass.id)).toEqual([{ gen: 2 }]);
    expect(await screenOf(code)).toBe('see_desk');
    expect(await screenOf(next as string)).toBe('choose');
  });
});

describe('swapping a guest row', () => {
  async function swap(pass: { id: string; orgId: string }, oldId: string) {
    const plan = await planGuestQuad(
      kit.ctx,
      { ...pass, mode: 'live' },
      kit.clock.now() + 3_600_000,
    );
    const g = jobGrant(jobCtxOf(kit), {
      purpose: 'org_mode.job.kiosk.guest_mint',
      job: 'kiosk.guest_mint',
      orgId: pass.orgId,
      mode: 'live',
      tables: ['pass_quad_codes'],
    });
    swapGuestRow(g, oldId, plan, kit.clock.now());
    await g.commit();
  }
  const rowId = async (passId: string) =>
    (
      await all<{ id: string }>(
        kit.env.DB,
        "SELECT id FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' AND retired_at IS NULL",
        [passId],
      )
    )[0]?.id as string;

  const guestRows = async (passId: string) =>
    (
      await all<{ n: number }>(
        kit.env.DB,
        "SELECT COUNT(*) AS n FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest'",
        [passId],
      )
    )[0]?.n;

  it('moves a live row on', async () => {
    const { pass } = await issue();
    const [before] = await live(pass.id);
    await swap(pass, await rowId(pass.id));
    expect(await live(pass.id)).toEqual([{ gen: (before?.gen ?? 0) + 1 }]);
  });

  it('does not revive a revoked row', async () => {
    const { pass } = await issue();
    const id = await rowId(pass.id);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = 1 WHERE id = ?', [id]);
    await swap(pass, id);
    expect(await live(pass.id)).toEqual([]);
  });

  it('does not revive an expired row the cron has not retired yet', async () => {
    const { pass } = await issue();
    const id = await rowId(pass.id);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET expires_at = 1 WHERE id = ?', [id]);
    const before = await live(pass.id);
    const rows = await guestRows(pass.id);
    await swap(pass, id);
    expect(await guestRows(pass.id)).toBe(rows);
    expect(await live(pass.id)).toEqual(before);
  });

  it('leaves the static code alone when the swap is refused', async () => {
    const { pass } = await issue();
    const id = await rowId(pass.id);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = 1 WHERE id = ?', [id]);
    await run(
      kit.env.DB,
      `INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, quad_ref, gen, salt, key_version, created_at)
       SELECT 'static-' || id, org_id, mode, 'pass', pass_id, 'STATIC' || quad_ref, 0, 0, key_version, created_at
       FROM pass_quad_codes WHERE id = ?`,
      [id],
    );
    await swap(pass, id);
    const [row] = await all<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass' AND retired_at IS NULL",
      [pass.id],
    );
    expect(row?.n).toBe(1);
  });

  it('does not add a second live row when another rotation won', async () => {
    const { pass } = await issue();
    const id = await rowId(pass.id);
    const [before] = await live(pass.id);
    await swap(pass, id);
    await swap(pass, id);
    expect(await live(pass.id)).toEqual([{ gen: (before?.gen ?? 0) + 1 }]);
  });
});
