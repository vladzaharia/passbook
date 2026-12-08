import { beforeAll, describe, expect, it } from 'vitest';
import { GUEST_CODE_MAX_WINDOW_MS } from '../../../shared/contracts/guest-codes.ts';
import { normaliseQuadCode } from '../../../shared/quad-code.ts';
import { all } from '../../platform/db.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { quadRefOf } from '../quad-codes/derive.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { guestCodeSlot, withGuestCode } from './guest-code.ts';
import { mintGuest } from './guest-test-fixtures.ts';

let kit: ScanKit;
let tpl: string;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
}, 30_000);

const rowsOf = (passId: string) =>
  all<Record<string, unknown>>(
    kit.env.DB,
    "SELECT * FROM pass_quad_codes WHERE pass_id = ? AND source = 'guest' ORDER BY gen",
    [passId],
  );

describe('guest code at issue', () => {
  it('puts the sentinel in the field and plans a row that holds only a keyed reference', async () => {
    const template = await kit.registry.resolve(tpl);
    const issued = await withGuestCode(
      kit.ctx,
      { orgId: kit.org.id, mode: 'live' },
      'some-pass',
      template.manifest,
      { plan: 'guest' },
    );
    expect(issued.input.memberNo).toBe(GUEST_CODE_SENTINEL);
    expect(issued.text).toMatch(/^[A-Z0-9]{4} [A-Z0-9]{4}$/);
    const quad = normaliseQuadCode(issued.text ?? '') ?? '';
    expect(issued.plan?.ref).toBe(await quadRefOf(kit.env, kit.org.id, 'live', quad));
    expect(JSON.stringify(issued.plan)).not.toContain(quad);
    expect(issued.plan?.expiresAt).toBeGreaterThan(kit.clock.now());
  });

  it('leaves a pass on another plan alone', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold', memberNo: 'M-1' });
    expect(pass.personalization.memberNo).toBe('M-1');
    expect(await rowsOf(pass.id)).toHaveLength(0);
  });
});

describe('minted rows', () => {
  it('rotation moves the generation and retires the old row; test and live stay apart', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const first = await mintGuest(kit, pass);
    const second = await mintGuest(kit, pass);
    expect(second).not.toBe(first);
    const rows = await rowsOf(pass.id);
    expect(rows.map((r) => r.gen)).toContain(1);
    expect(rows.filter((r) => r.retired_at === null)).toHaveLength(1);
    const test = await kit.scanPass(tpl, { plan: 'guest' }, { mode: 'test' });
    await mintGuest(kit, test);
    expect((await rowsOf(test.id))[0]?.mode).toBe('test');
  });
});

describe('guest window clamp', () => {
  it('never runs past the platform maximum from the pass creation', async () => {
    const template = await kit.registry.resolve(tpl);
    const createdAt = kit.clock.now();
    const far = new Date(createdAt + 3 * GUEST_CODE_MAX_WINDOW_MS).toISOString();
    const slot = await guestCodeSlot(kit.ctx, {
      orgId: kit.org.id,
      manifest: template.manifest,
      input: { plan: 'guest', validUntil: far },
      createdAt,
    });
    expect(slot?.expiresAt).toBeLessThanOrEqual(createdAt + GUEST_CODE_MAX_WINDOW_MS);
  });
});
