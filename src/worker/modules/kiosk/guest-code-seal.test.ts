import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/fake-auth.ts';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { createApp } from '../../app.ts';
import { all, first } from '../../platform/db.ts';
import { GUEST_CODE_PREFIX, GUEST_CODE_SENTINEL } from '../passes/guest-code-seal.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { createScannerStore } from '../scan/auth-store.ts';
import { ORIGIN, type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { guestCodeDigest } from './guest-code.ts';

/** The migration that adds the seal table: named once so a renumber touches one line. */
const SEAL_MIGRATION = '0598_kiosk_guest_code_seals';

let kit: ScanKit;
let fake: ReturnType<typeof fakeAuth>;
let tpl: string;
let send: (method: string, path: string, body?: unknown) => Promise<Response>;
const admin = () => fake.session({ userId: 'admin-1', roles: ['user'] });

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
  send = (method, path, body) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1${path}`,
        {
          method,
          headers: { ...admin(), 'content-type': 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        kit.env,
      ),
    );
}, 30_000);

/** Everything a pass writes that a reader or an export could reach, as one string. */
async function stored(passId: string): Promise<string> {
  const db = kit.env.DB;
  const parts = await Promise.all([
    all(db, 'SELECT personalization, pending_pass_json FROM passes WHERE id = ?', [passId]),
    all(db, 'SELECT personalization, pass_json FROM pass_versions WHERE pass_id = ?', [passId]),
    all(db, 'SELECT data FROM pass_events WHERE pass_id = ?', [passId]),
    all(db, 'SELECT detail FROM audit_log WHERE target_id = ?', [passId]),
  ]);
  return JSON.stringify(parts);
}

describe(`guest code seal (${SEAL_MIGRATION})`, () => {
  it('holds no plaintext in the pass rows, versions, events or audit', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const code = await guestCodeOf(kit.env, pass);
    expect(await stored(pass.id)).not.toContain(code);
    expect(await stored(pass.id)).toContain(GUEST_CODE_SENTINEL);
    const rotated = await send('POST', `/passes/${pass.id}/guest-code`);
    const next = ((await rotated.json()) as { code: string }).code;
    expect(await stored(pass.id)).not.toContain(next);
    expect(await stored(pass.id)).not.toContain(code);
  });

  it('kills the old code and emits the new one after a rotation', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const old = await guestCodeOf(kit.env, pass);
    const res = await send('POST', `/passes/${pass.id}/guest-code`);
    const { code } = (await res.json()) as { code: string };
    const digestOf = (c: string) => guestCodeDigest(kit.env, kit.org.id, 'live', c);
    const lookup = (c: string) =>
      first(kit.env.DB, 'SELECT pass_id FROM pass_guest_codes WHERE code_digest = ?', [c]);
    expect(await lookup(await digestOf(old))).toBeNull();
    expect(await lookup(await digestOf(code))).toEqual({ pass_id: pass.id });
    expect(await guestCodeOf(kit.env, pass)).toBe(code);
  });

  it('refuses the mark prefix in the join name', async () => {
    for (const memberName of [GUEST_CODE_SENTINEL, `x ${GUEST_CODE_PREFIX.toUpperCase()}:1]]`]) {
      await expect(kit.scanPass(tpl, { plan: 'guest', memberName })).rejects.toMatchObject({
        code: 'GUEST_CODE_RESERVED',
      });
    }
  });

  it('refuses the mark prefix in an update through the API', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const res = await send('PATCH', `/passes/${pass.id}`, {
      input: { memberName: GUEST_CODE_SENTINEL },
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { code: string }).code).toBe('GUEST_CODE_RESERVED');
    const code = await guestCodeOf(kit.env, pass);
    expect(await stored(pass.id)).not.toContain(code);
  });
});
