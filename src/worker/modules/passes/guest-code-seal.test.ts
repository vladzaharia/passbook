import { beforeAll, describe, expect, it } from 'vitest';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { guestCodeDigest, revealGuestCode, sealGuestCode } from './guest-code-seal.ts';
import { readGuestCodeSeal } from './repo-guest-code-seal.ts';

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

describe('revealGuestCode', () => {
  it('opens a seal whose code has the stored digest', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const code = await guestCodeOf(kit.env, { id: pass.id, orgId: kit.org.id });
    expect(code).toMatch(/^[0-9A-Z]{6}$/);
  });

  it('fails closed when the opened code is not the one the digest names', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const owner = { id: pass.id, orgId: kit.org.id };
    const other = await guestCodeDigest(kit.env, kit.org.id, 'live', 'K7M2QX');
    const swapped = await sealGuestCode(kit.env, 'R4T9VW', {
      passId: pass.id,
      orgId: kit.org.id,
      digest: other,
    });
    await expect(
      revealGuestCode(kit.env, owner, { ...swapped, mode: 'live' }),
    ).rejects.toMatchObject({
      code: 'GUEST_CODE_SEAL_MISSING',
    });
    await expect(revealGuestCode(kit.env, owner, null)).rejects.toMatchObject({
      code: 'GUEST_CODE_SEAL_MISSING',
    });
    const stored = await readGuestCodeSeal(kit.env.DB, kit.org.id, pass.id);
    await expect(
      revealGuestCode(kit.env, { ...owner, id: 'another-pass' }, stored),
    ).rejects.toMatchObject({ code: 'GUEST_CODE_SEAL_MISSING' });
  });
});
