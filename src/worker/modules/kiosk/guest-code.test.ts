import { beforeAll, describe, expect, it } from 'vitest';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { all, first } from '../../platform/db.ts';
import { toBase64Url } from '../../platform/ids.ts';
import { GUEST_CODE_SENTINEL } from '../passes/guest-code-seal.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { guestCodeDigest, newGuestCode, reserveGuestCode } from './guest-code.ts';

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

const CROCKFORD = /^[0-9A-HJKMNP-TV-Z]{6}$/;
const rowsOf = (passId: string) =>
  all<Record<string, unknown>>(kit.env.DB, 'SELECT * FROM pass_guest_codes WHERE pass_id = ?', [
    passId,
  ]);
const slot = (passId: string, orgId = kit.org.id, mode: 'live' | 'test' = 'live') => ({
  orgId,
  mode,
  passId,
  expiresAt: kit.clock.now() + 1000,
});
const scripted = (...draws: Uint8Array[]) => {
  const queue = [...draws];
  return {
    ...kit.ctx,
    ids: {
      ...kit.ctx.ids,
      token: (n: number) => {
        const next = queue.shift();
        return next ? toBase64Url(next) : kit.ctx.ids.token(n);
      },
    },
  };
};

describe('guest code at issue', () => {
  it('seals a Crockford code, leaves the mark in the field and stores only its digest', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    expect(pass.personalization.memberNo).toBe(GUEST_CODE_SENTINEL);
    const code = await guestCodeOf(kit.env, pass);
    expect(code).toMatch(CROCKFORD);
    const rows = await rowsOf(pass.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.code_digest).toBe(await guestCodeDigest(kit.env, kit.org.id, 'live', code));
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(rows[0]?.expires_at).toBeGreaterThan(kit.clock.now());
  });

  it('leaves a pass on another plan alone', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold', memberNo: 'M-1' });
    expect(pass.personalization.memberNo).toBe('M-1');
    expect(await rowsOf(pass.id)).toHaveLength(0);
  });

  it('keeps test and live codes apart', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' }, { mode: 'test' });
    const code = await guestCodeOf(kit.env, pass);
    const row = (await rowsOf(pass.id))[0];
    expect(row?.mode).toBe('test');
    expect(row?.code_digest).not.toBe(await guestCodeDigest(kit.env, kit.org.id, 'live', code));
    expect(await guestCodeDigest(kit.env, 'other-org', 'test', code)).not.toBe(row?.code_digest);
  });
});

describe('code drawing', () => {
  it('maps 30 random bits to six characters', () => {
    expect(newGuestCode(scripted(new Uint8Array([0, 0, 0, 0])))).toBe('000000');
    expect(newGuestCode(scripted(new Uint8Array([255, 255, 255, 255])))).toBe('ZZZZZZ');
  });

  it('draws again when the digest is taken', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold' });
    const taken = await reserveGuestCode(scripted(new Uint8Array([0, 0, 0, 0])), slot(pass.id));
    expect(taken.code).toBe('000000');
    const next = await reserveGuestCode(
      scripted(new Uint8Array([0, 0, 0, 0]), new Uint8Array([8, 0, 0, 0])),
      slot(pass.id),
    );
    expect(next.code).toBe('100000');
    const stored = await first<{ n: number }>(
      kit.env.DB,
      'SELECT count(*) AS n FROM pass_guest_codes WHERE pass_id = ?',
      [pass.id],
    );
    expect(stored?.n).toBe(2);
  });

  it('gives up after eight collisions', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold' });
    await reserveGuestCode(scripted(new Uint8Array([16, 0, 0, 0])), slot(pass.id));
    const same = Array.from({ length: 8 }, () => new Uint8Array([16, 0, 0, 0]));
    await expect(reserveGuestCode(scripted(...same), slot(pass.id))).rejects.toMatchObject({
      code: 'GUEST_CODE_EXHAUSTED',
    });
  });

  it('lets another org or mode hold the same code', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold' });
    const draw = new Uint8Array([24, 0, 0, 0]);
    await reserveGuestCode(scripted(draw), slot(pass.id));
    const other = await kit.scanPass(tpl, { plan: 'gold' }, { mode: 'test' });
    const again = await reserveGuestCode(scripted(draw), slot(other.id, kit.org.id, 'test'));
    expect(again.code).toBe(newGuestCode(scripted(draw)));
  });
});
