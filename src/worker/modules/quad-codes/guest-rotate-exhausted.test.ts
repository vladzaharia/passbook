import { beforeAll, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { mintGuest } from '../kiosk/guest-test-fixtures.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { rotateOrgGuestRows } from './guest-rotate.ts';
import { QuadCodeExhaustedError } from './service.ts';

const state = vi.hoisted(() => ({ exhausted: false }));
vi.mock('./service.ts', async (importOriginal) => {
  const real = await importOriginal<typeof import('./service.ts')>();
  return {
    ...real,
    planGuestQuad: (...args: Parameters<typeof real.planGuestQuad>) => {
      if (state.exhausted) throw new real.QuadCodeExhaustedError();
      return real.planGuestQuad(...args);
    },
  };
});

let kit: ScanKit;
beforeAll(async () => {
  kit = await setupScanKit();
}, 30_000);

describe('guest rotation with no code left', () => {
  it('revokes the guest row when no slot is free', async () => {
    const tpl = await kit.scanTemplate('Guest card', {
      actions: [CHECK_IN],
      access: ACCESS,
      roles: { guestCode: 'memberNo' },
    });
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await mintGuest(kit, pass);
    state.exhausted = true;
    try {
      expect(
        await rotateOrgGuestRows(
          createJobContext(kit.env, 'test', { clock: kit.clock }),
          kit.org.id,
          'live',
        ),
      ).toBe(1);
    } finally {
      state.exhausted = false;
    }
    const rows = await all(
      kit.env.DB,
      "SELECT 1 FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' AND retired_at IS NULL",
      [pass.id],
    );
    expect(rows).toHaveLength(0);
    expect(new QuadCodeExhaustedError().code).toBe('QUAD_CODE_EXHAUSTED');
  });
});
