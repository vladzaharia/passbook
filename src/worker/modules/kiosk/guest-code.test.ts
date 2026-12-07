import { beforeAll, describe, expect, it } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { openStoredPassJson } from '../passes/stored-pass-json.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { guestCodeDigest, reserveGuestCode } from './guest-code.ts';
import { shownGuestCode } from './guest-code-test-fixtures.ts';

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
describe('guest code at issue', () => {
  it('writes a Crockford code into the field and stores only its digest', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const code = await shownGuestCode(kit.env, pass);
    expect(code).toMatch(CROCKFORD);
    const rows = await rowsOf(pass.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.code_digest).toBe(await guestCodeDigest(kit.env, kit.org.id, 'live', code));
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(rows[0]?.expires_at).toBeGreaterThan(kit.clock.now());
  });

  it('keeps the code out of the stored rows and opens it where the pass is shown', async () => {
    const shownTpl = await kit.scanTemplate(
      'Guest code shown',
      { actions: [CHECK_IN], access: ACCESS, roles: { guestCode: 'memberNo' } },
      { barcode: '{{memberNo}}' },
    );
    const pass = await kit.scanPass(shownTpl, { plan: 'guest' });
    const code = await shownGuestCode(kit.env, pass);
    const row = await first<{ stored: string; pass_json: string }>(
      kit.env.DB,
      `SELECT json_object('p', p.personalization, 'v', (SELECT group_concat(personalization || coalesce(pass_json, ''))
                FROM pass_versions WHERE pass_id = p.id), 'q', coalesce(p.pending_pass_json, '')) AS stored,
              (SELECT pass_json FROM pass_versions WHERE pass_id = p.id AND pass_json IS NOT NULL
                ORDER BY version DESC LIMIT 1) AS pass_json
         FROM passes p WHERE p.id = ?`,
      [pass.id],
    );
    expect(row?.stored).not.toContain(code);
    expect(row?.pass_json).not.toContain(code);
    expect(row?.pass_json).toContain('[[pb-guest-code:');
    const shown = await openStoredPassJson(
      kit.ctx,
      { id: pass.id, orgId: kit.org.id, scanCodeDigest: null },
      row?.pass_json ?? null,
    );
    expect(JSON.stringify(shown)).toContain(code);
    expect(JSON.stringify(shown)).not.toContain('[[pb-guest-code:');
  });

  it('finds the pass by the digest of the code', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const digest = await guestCodeDigest(
      kit.env,
      kit.org.id,
      'live',
      await shownGuestCode(kit.env, pass),
    );
    expect(await rowsOf(pass.id)).toMatchObject([{ code_digest: digest }]);
  });

  it('leaves a pass on another plan alone', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold', memberNo: 'M-1' });
    expect(pass.personalization.memberNo).toBe('M-1');
    expect(await rowsOf(pass.id)).toHaveLength(0);
  });

  it('keeps test and live codes apart', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' }, { mode: 'test' });
    const code = await shownGuestCode(kit.env, pass);
    const row = (await rowsOf(pass.id))[0];
    expect(row?.mode).toBe('test');
    expect(row?.code_digest).not.toBe(await guestCodeDigest(kit.env, kit.org.id, 'live', code));
    expect(await guestCodeDigest(kit.env, 'other-org', 'test', code)).not.toBe(row?.code_digest);
  });
});

describe('code derivation', () => {
  it('counts on to the next code when the digest is taken', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold' });
    const one = await reserveGuestCode(kit.ctx, slot(pass.id));
    expect(one.code).toMatch(CROCKFORD);
    expect(one.mark).toBe('[[pb-guest-code:1]]');
    const next = await reserveGuestCode(kit.ctx, slot(pass.id));
    expect(next.mark).toBe('[[pb-guest-code:2]]');
    expect(next.code).not.toBe(one.code);
    const stored = await first<{ n: number }>(
      kit.env.DB,
      'SELECT count(*) AS n FROM pass_guest_codes WHERE pass_id = ?',
      [pass.id],
    );
    expect(stored?.n).toBe(2);
  });

  it('gives up after eight collisions', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold' });
    for (let i = 0; i < 8; i++) await reserveGuestCode(kit.ctx, slot(pass.id));
    await expect(reserveGuestCode(kit.ctx, slot(pass.id))).rejects.toMatchObject({
      code: 'GUEST_CODE_EXHAUSTED',
    });
  });

  it('lets the test mode hold the same code as live', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold' });
    const live = await reserveGuestCode(kit.ctx, slot(pass.id));
    const test = await reserveGuestCode(kit.ctx, slot(pass.id, kit.org.id, 'test'));
    expect(test.code).toBe(live.code);
    expect(test.digest).not.toBe(live.digest);
  });
});
