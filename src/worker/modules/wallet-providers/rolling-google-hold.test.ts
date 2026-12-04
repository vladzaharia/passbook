// BL15 T4 and T5: the second Google save of a linked badge holds it; an unlinked pass is never held.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installKeysetTestEnv } from '../../../../test/helpers/credential-keyset.ts';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { googleRollingKey } from '../passes/rolling-emit.ts';
import { clearGoogleCallbackKeyCache } from './google-callback-crypto.ts';
import { type CallbackFixture, callbackApp, fixtureOn } from './google-callback-test-fixtures.ts';
import {
  type CallbackSigningKeys,
  callbackKeyset,
  makeCallbackSigningKeys,
  signedGoogleEvent,
} from './google-callback-test-kit.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { googleOfferBlocked } from './repo-google-badge-saves.ts';
import { googleRollingWrite } from './rolling-google.ts';
import { seedRolling } from './rolling-google-fixtures.ts';

beforeAll(async () => {
  setWalletProvidersEnabledForTest(true);
  vi.setConfig({ testTimeout: 60_000 });
  keys = await makeCallbackSigningKeys();
});
let keys: CallbackSigningKeys;
const testEnv = installKeysetTestEnv();
beforeEach(() => clearGoogleCallbackKeyCache());
afterEach(() => vi.unstubAllGlobals());

const event = (f: CallbackFixture, nonce: string, eventType: 'save' | 'del' = 'save') => ({
  classId: f.classId,
  objectId: f.objectId,
  nonce,
  eventType,
  expTimeMillis: String(f.f.kit.clock.now() + 600_000),
});

async function setup(linked: boolean) {
  const f = await fixtureOn((await testEnv()).DB);
  const db = f.f.kit.env.DB;
  const logs: string[] = [];
  const app = callbackApp(f.f, logs);
  const pass = await seedRolling(f.f.kit, f.f.pass.id);
  if (linked) {
    const staff = await makeScanStaff(f.f.kit.fx, { orgId: pass.orgId, role: 'door' });
    await run(
      db,
      `INSERT INTO scan_staff_badges (id, org_id, staff_id, pass_id, mode, created_by_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, NULL, 1)`,
      [f.f.kit.fx.ids.id(), pass.orgId, staff.id, pass.id, pass.mode],
    );
  }
  vi.stubGlobal('fetch', async () =>
    Response.json(await callbackKeyset(keys.root, f.f.kit.clock.now() + 600_000)),
  );
  const send = async (nonce: string, type: 'save' | 'del' = 'save') =>
    (
      await app.request(
        f.callbackUrl,
        {
          method: 'POST',
          body: await signedGoogleEvent(keys, f.f.google.issuerId, event(f, nonce, type), {
            keyExpiration: f.f.kit.clock.now() + 600_000,
          }),
        },
        f.f.kit.env,
      )
    ).status;
  const held = async () =>
    (
      await first<{ held_at: number | null }>(
        db,
        'SELECT held_at FROM wallet_google_badge_saves WHERE instance_id = ?',
        [f.instance.id],
      )
    )?.held_at ?? null;
  return { f, db, logs, pass, send, held };
}

describe('google second save of a linked badge', () => {
  it('holds on the second save: seed rotated, INACTIVE with no code, offer refused, notice and audit', async () => {
    const s = await setup(true);
    const before = await googleRollingKey(s.f.f.kit.ctx, s.pass);
    expect(await s.send('n1')).toBe(204);
    expect(await s.held()).toBeNull();
    expect(await s.send('n2')).toBe(204);
    expect(await s.held()).not.toBeNull();
    const after = await googleRollingKey(s.f.f.kit.ctx, s.pass);
    expect(after?.keyHex).not.toBe(before?.keyHex);
    const w = await googleRollingWrite(
      s.f.f.kit.ctx,
      { orgId: s.pass.orgId, mode: s.pass.mode, passId: s.pass.id, instanceId: s.f.instance.id },
      { state: 'ACTIVE', barcode: { type: 'QR_CODE', value: 'x' } } as never,
    );
    const p = w.projection as unknown as Record<string, unknown>;
    expect(p.state).toBe('INACTIVE');
    expect(p.barcode).toBeUndefined();
    expect(p.rotatingBarcode).toBeUndefined();
    expect(await googleOfferBlocked(s.db, s.pass.id)).toBe(true);
    const audit = await all<{ detail: string }>(
      s.db,
      "SELECT detail FROM audit_log WHERE action = 'wallet.google_second_save' AND target_id = ?",
      [s.pass.id],
    );
    expect(audit).toHaveLength(1);
    expect(JSON.parse(audit[0]?.detail ?? '{}')).toEqual({ instanceId: s.f.instance.id });
    const joined = s.logs.join('\n');
    expect(joined).toContain('BADGE_GOOGLE_SECOND_SAVE');
    expect(joined).toContain('google_second_save');
  });

  it('counts a replayed nonce once and does not hold save, remove, save', async () => {
    const s = await setup(true);
    expect(await s.send('a')).toBe(204);
    expect(await s.send('a')).toBe(204);
    expect(await s.held()).toBeNull();
    s.f.f.kit.clock.advance(1000);
    expect(await s.send('b', 'del')).toBe(204);
    expect(await s.send('c')).toBe(204);
    expect(await s.held()).toBeNull();
    expect(await googleOfferBlocked(s.db, s.pass.id)).toBe(false);
  });

  it('never holds a pass with no badge link, and writes no row for it', async () => {
    const s = await setup(false);
    expect(await s.send('x1')).toBe(204);
    expect(await s.send('x2')).toBe(204);
    expect(await s.send('x3')).toBe(204);
    expect(
      await all(s.db, 'SELECT instance_id FROM wallet_google_badge_saves WHERE pass_id = ?', [
        s.pass.id,
      ]),
    ).toEqual([]);
    expect(await googleOfferBlocked(s.db, s.pass.id)).toBe(false);
  });
});
