import { beforeEach, describe, expect, it } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import { startCredentialTransfer } from '../passes/credential-transfer.ts';
import { rotateOrgGuestRows } from '../quad-codes/guest-rotate.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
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

  it('the bulk form moves every live guest code of the org and mode on, in batches', async () => {
    const issued = [];
    for (let i = 0; i < 12; i += 1) issued.push(await issue());
    const other = await kit.scanPass(tpl, { plan: 'guest' }, { mode: 'test' });
    expect(
      await rotateOrgGuestRows(
        createJobContext(kit.env, 'test', { clock: kit.clock }),
        kit.org.id,
        'live',
      ),
    ).toBe(12);
    expect(await screenOf(issued[0]?.code as string)).toBe('see_desk');
    for (const { pass } of issued) {
      expect(await live(pass.id)).toEqual([{ gen: 2 }]);
      expect(await screenOf((await guestTextOfPass(kit.ctx, pass)) as string)).toBe('choose');
    }
    expect(await live(other.id)).toEqual([{ gen: 0 }]);
    const stray = await first(
      kit.env.DB,
      "SELECT 1 FROM pass_quad_codes WHERE source = 'guest' AND gen > 2",
    );
    expect(stray).toBeNull();
  });
});
