import { describe, expect, it } from 'vitest';
import { jobGrant } from '../../platform/authority.ts';
import { all } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import { swapGuestRow } from '../quad-codes/repo-guest.ts';
import { planGuestQuad } from '../quad-codes/service.ts';
import { seedRolling } from '../wallet-providers/rolling-google-test-fixtures.ts';
import { startCredentialTransfer } from './credential-transfer.ts';
import { type Kit, setupKit } from './pass-test-fixtures.ts';

const system = { type: 'system', id: null } as const;
const target = { holderEmail: 'next@example.test', ownerUserId: null } as const;

const liveStatic = (kit: Kit, id: string) =>
  all<{ id: string }>(
    kit.env.DB,
    "SELECT id FROM pass_quad_codes WHERE pass_id = ? AND source = 'pass' AND retired_at IS NULL",
    [id],
  );

async function transfer(kit: Kit, id: string) {
  const expected = await getHolderPass(kit.env.DB, id, null);
  if (!expected) throw new Error('Missing holder source');
  const result = await startCredentialTransfer(jobCtxOf(kit), system, id, target, null, {
    kind: 'tenant-holder',
    expected,
  });
  expect(result.state).toBe('completed');
}

describe('credential transfer and static QuadCodes', () => {
  it('a plain pass gets a fresh static row', async () => {
    const kit = await setupKit();
    const pass = await kit.pass();
    const [before] = await liveStatic(kit, pass.id);
    expect(before).toBeTruthy();
    await transfer(kit, pass.id);
    const after = await liveStatic(kit, pass.id);
    expect(after).toHaveLength(1);
    expect(after[0]?.id).not.toBe(before?.id);
  });

  it('a rolling pass keeps no live static row', async () => {
    const kit = await setupKit();
    const pass = await kit.pass();
    await seedRolling(kit, pass.id);
    await transfer(kit, pass.id);
    expect(await liveStatic(kit, pass.id)).toHaveLength(0);
  });

  it('a guest pass keeps no live static row', async () => {
    const kit = await setupKit();
    const pass = await kit.pass();
    const ctx = jobCtxOf(kit);
    const g = jobGrant(ctx, {
      purpose: 'org_mode.job.kiosk.guest_mint',
      job: 'kiosk.guest_mint',
      orgId: pass.orgId,
      mode: pass.mode,
      tables: ['pass_quad_codes'],
    });
    swapGuestRow(g, null, await planGuestQuad(ctx, pass, 9999999999999), kit.clock.now());
    await g.commit();
    await transfer(kit, pass.id);
    expect(await liveStatic(kit, pass.id)).toHaveLength(0);
  });
});
