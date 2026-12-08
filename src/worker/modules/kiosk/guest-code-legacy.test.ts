import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { GUEST_CODE_SENTINEL } from '../passes/guest-code-seal.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import {
  ORIGIN,
  type ScanKit,
  setupScanKit,
  startScanCredentialTransfer,
} from '../scan/test-kit.ts';
import { guestCodeDigest } from './guest-code.ts';
import { passIdOfGuestCode } from './repo-guest-codes.ts';

let kit: ScanKit;
let tpl: string;
let fake: ReturnType<typeof fakeAuth>;
let rotate: (passId: string) => Promise<Response>;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  const app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  rotate = (passId) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1/passes/${passId}/guest-code`,
        { method: 'POST', headers: fake.session({ userId: 'admin-1', roles: ['user'] }) },
        kit.env,
      ),
    );
}, 30_000);

const opens = async (code: string) =>
  passIdOfGuestCode(
    kit.env.DB,
    kit.org.id,
    'live',
    await guestCodeDigest(kit.env, kit.org.id, 'live', code),
    0,
  );
const fieldOf = async (passId: string) =>
  JSON.parse(
    (
      await first<{ personalization: string }>(
        kit.env.DB,
        'SELECT personalization FROM passes WHERE id = ?',
        [passId],
      )
    )?.personalization ?? '{}',
  ).memberNo as string;

describe('a pass with an older form of the value', () => {
  it('rotates to a code that opens it, with the mark in the field', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold', memberNo: 'LEGACY1' });
    await run(
      kit.env.DB,
      'UPDATE passes SET personalization = json_set(personalization, ?, ?) WHERE id = ?',
      ['$.plan', 'guest', pass.id],
    );
    expect(await fieldOf(pass.id)).toBe('LEGACY1');
    const res = await rotate(pass.id);
    expect(res.status).toBe(200);
    expect(await fieldOf(pass.id)).toBe(GUEST_CODE_SENTINEL);
    const code = await guestCodeOf(kit.env, { id: pass.id, orgId: kit.org.id });
    expect(code).not.toBe('LEGACY1');
    expect(await opens(code)).toBe(pass.id);
  });
});

describe('a transfer with no guest slot left', () => {
  it('revokes the old code and gives the new holder none', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const old = await guestCodeOf(kit.env, { id: pass.id, orgId: kit.org.id });
    await run(
      kit.env.DB,
      'UPDATE passes SET personalization = json_set(personalization, ?, ?) WHERE id = ?',
      ['$.plan', 'gold', pass.id],
    );
    await startScanCredentialTransfer(kit, pass.id);
    expect(await opens(old)).toBeNull();
    expect(await fieldOf(pass.id)).toBe('');
    const rows = (sql: string) => all(kit.env.DB, sql, [pass.id]);
    expect(await rows('SELECT 1 FROM pass_guest_code_seals WHERE pass_id = ?')).toHaveLength(0);
    expect(await rows('SELECT 1 FROM pass_guest_codes WHERE pass_id = ?')).toHaveLength(0);
  });
});
