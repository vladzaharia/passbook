import { beforeEach, describe, expect, it, vi } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import { startCredentialTransfer } from '../passes/credential-transfer.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { mintGuest } from './guest-test-fixtures.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

const state = vi.hoisted(() => ({
  exhausted: false,
  between: null as null | (() => Promise<void>),
}));
vi.mock('../quad-codes/service.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../quad-codes/service.ts')>();
  return {
    ...real,
    planGuestQuad: async (...args: Parameters<typeof real.planGuestQuad>) => {
      if (state.exhausted) throw new real.QuadCodeExhaustedError();
      await state.between?.();
      return real.planGuestQuad(...args);
    },
  };
});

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

async function transfer(passId: string) {
  const expected = await getHolderPass(kit.env.DB, passId, null);
  if (!expected) throw new Error('Missing holder source');
  return startCredentialTransfer(
    jobCtxOf(kit),
    system,
    passId,
    { holderEmail: 'next@example.test', ownerUserId: null },
    null,
    { kind: 'tenant-holder', expected },
  );
}

describe('guest code on a transfer that cannot rotate it', () => {
  it('with no code left, retires the row: the old code misses and the new holder has none', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const code = await mintGuest(kit, pass, kit.clock.now() + 86_400_000);
    expect(await screenOf(code)).toBe('choose');
    state.exhausted = true;
    try {
      expect((await transfer(pass.id)).state).toBe('completed');
    } finally {
      state.exhausted = false;
    }
    expect(await live(pass.id)).toEqual([]);
    expect(await screenOf(code)).toBe('see_desk');
    expect(await guestTextOfPass(kit.ctx, { id: pass.id, orgId: pass.orgId })).toBeNull();
    const stored = await all<{ personalization: string }>(
      kit.env.DB,
      'SELECT personalization FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(JSON.parse(stored[0]?.personalization ?? '{}').memberNo).toBe('');
  });

  it('refuses when the window changed after it was read, leaving the code as it was', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await mintGuest(kit, pass, kit.clock.now() + 86_400_000);
    const before = await live(pass.id);
    state.between = async () => {
      await run(
        kit.env.DB,
        "UPDATE pass_quad_codes SET expires_at = expires_at + 1000 WHERE pass_id = ? AND source = 'guest'",
        [pass.id],
      );
    };
    let result: Awaited<ReturnType<typeof transfer>> | undefined;
    try {
      result = await transfer(pass.id).catch(() => undefined);
    } finally {
      state.between = null;
    }
    expect(result?.state).not.toBe('completed');
    expect(await live(pass.id)).toEqual(before);
  });
});
