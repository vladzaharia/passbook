import { describe, expect, it } from 'vitest';
import { rotateCode } from '../channels/replace.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { mintGuest } from '../kiosk/guest-test-fixtures.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { setupScanKit } from '../scan/test-kit.ts';
import { newPassCode } from './new-code.ts';

async function setup() {
  const kit = await setupScanKit();
  const tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
  const kiosk = (
    await pairKiosk(kit, tpl, {
      entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
    })
  ).headers;
  const screenOf = async (code: string) =>
    ((await (await kit.post(kiosk, '/kiosk/code', { code })).json()) as { screen: string }).screen;
  const guest = async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    return { pass, code: await mintGuest(kit, pass, kit.clock.now() + 86_400_000) };
  };
  return { kit, screenOf, guest, ctx: jobCtxOf({ ctx: kit.ctx }) };
}

describe('a new scan code renews the guest code', () => {
  it('admin New code: the old guest code gets the uniform miss and the new one works', async () => {
    const t = await setup();
    const { pass, code } = await t.guest();
    expect(await t.screenOf(code)).toBe('choose');
    await newPassCode(t.ctx, { type: 'system', id: null }, pass.id, null);
    expect(await t.screenOf(code)).toBe('see_desk');
    const next = (await guestTextOfPass(t.kit.ctx, pass)) as string;
    expect(next).not.toBe(code);
    expect(await t.screenOf(next)).toBe('choose');
  });

  it('channel replace: the old guest code gets the uniform miss and the new one works', async () => {
    const t = await setup();
    const { pass, code } = await t.guest();
    expect(await t.screenOf(code)).toBe('choose');
    expect(await rotateCode(t.ctx, pass.id, 'channel_apply:run-guest')).toBe('rotated');
    expect(await t.screenOf(code)).toBe('see_desk');
    const next = (await guestTextOfPass(t.kit.ctx, pass)) as string;
    expect(next).not.toBe(code);
    expect(await t.screenOf(next)).toBe('choose');
  });
});
