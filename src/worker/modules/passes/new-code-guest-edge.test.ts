import { beforeEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { mintGuest } from '../kiosk/guest-test-fixtures.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { newPassCode } from './new-code.ts';
import { publishPass } from './publish.ts';

const state = vi.hoisted(() => ({ exhausted: false }));
vi.mock('../quad-codes/service.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../quad-codes/service.ts')>();
  return {
    ...real,
    planGuestQuad: async (...args: Parameters<typeof real.planGuestQuad>) => {
      if (state.exhausted) throw new real.QuadCodeExhaustedError();
      return real.planGuestQuad(...args);
    },
  };
});

let kit: ScanKit;
let tpl: string;
let kiosk: Record<string, string>;
const system = { type: 'system', id: null } as const;

beforeEach(async () => {
  state.exhausted = false;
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
const guestRows = (passId: string) =>
  all<{ id: string; gen: number; retired_at: number | null }>(
    kit.env.DB,
    "SELECT id, gen, retired_at FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' ORDER BY gen",
    [passId],
  );

async function guest() {
  const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
  return { pass, code: await mintGuest(kit, pass, kit.clock.now() + 86_400_000) };
}

describe('a new scan code and the guest code: edges', () => {
  it('an ordinary publish or edit leaves the guest row alone', async () => {
    const { pass, code } = await guest();
    const before = await guestRows(pass.id);
    const base = {
      orgScope: { orgId: kit.org.id, mode: pass.mode, principal: 'session' as const },
      passId: pass.id,
      cause: 'admin' as const,
      actor: system,
    };
    const ctx = jobCtxOf({ ctx: kit.ctx });
    await publishPass(ctx, { ...base, force: true });
    await publishPass(ctx, {
      ...base,
      mutate: (current) => ({
        personalization: { ...current.personalization, firstName: 'Bea' },
        fieldSources: { ...current.fieldSources },
      }),
    });
    expect(await guestRows(pass.id)).toEqual(before);
    expect(await screenOf(code)).toBe('choose');
  });

  it('with no code left for the guest, a new scan code revokes the guest code', async () => {
    const { pass, code } = await guest();
    expect(await screenOf(code)).toBe('choose');
    state.exhausted = true;
    await newPassCode(jobCtxOf({ ctx: kit.ctx }), system, pass.id, null);
    const rows = await guestRows(pass.id);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.retired_at !== null)).toBe(true);
    expect(await screenOf(code)).toBe('see_desk');
  });
});
