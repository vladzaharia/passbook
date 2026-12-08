import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { all, first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { guestCodeDigest } from '../kiosk/guest-code.ts';
import { passIdOfGuestCode } from '../kiosk/repo-guest-codes.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { convertGuestCodesAtRest, GUEST_AT_REST_DONE } from './guest-code-at-rest-job.ts';
import { GUEST_CODE_SENTINEL } from './guest-code-seal.ts';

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
afterEach(() => setAtRest());

const db = () => kit.env.DB;
const sealRows = (id: string) =>
  all(db(), 'SELECT 1 FROM pass_guest_code_seals WHERE pass_id = ?', [id]);
const flag = () =>
  first(db(), "SELECT value FROM settings WHERE scope = 'system' AND key = ?", [
    GUEST_AT_REST_DONE,
  ]);

/** A guest pass as the earlier writers left it: the code in the input and the stored texts, no seal. */
async function legacyGuestPass() {
  const pass = await kit.scanPass(tpl, { plan: 'guest' });
  const owner = { id: pass.id, orgId: kit.org.id };
  const code = await guestCodeOf(kit.env, owner);
  await run(db(), 'DELETE FROM pass_guest_code_seals WHERE pass_id = ?', [pass.id]);
  await run(
    db(),
    "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', ?) WHERE id = ?",
    [code, pass.id],
  );
  await run(
    db(),
    `UPDATE pass_versions SET personalization = json_set(personalization, '$.memberNo', ?),
       pass_json = replace(pass_json, ?, ?) WHERE pass_id = ?`,
    [code, GUEST_CODE_SENTINEL, code, pass.id],
  );
  return { pass, code, owner };
}

const texts = async (id: string) =>
  JSON.stringify([
    await all(db(), 'SELECT personalization, pending_pass_json FROM passes WHERE id = ?', [id]),
    await all(db(), 'SELECT personalization, pass_json FROM pass_versions WHERE pass_id = ?', [id]),
  ]);

describe('convertGuestCodesAtRest', () => {
  it('seals the code and puts the mark in the pass and its versions', async () => {
    await run(db(), "DELETE FROM settings WHERE scope = 'system' AND key = ?", [
      GUEST_AT_REST_DONE,
    ]);
    const { pass, code, owner } = await legacyGuestPass();
    expect(await texts(pass.id)).toContain(code);
    const ctx = createJobContext(kit.env, 'test', { clock: kit.clock });
    await convertGuestCodesAtRest(ctx);
    expect(await texts(pass.id)).not.toContain(code);
    expect(await texts(pass.id)).toContain(GUEST_CODE_SENTINEL);
    expect(await sealRows(pass.id)).toHaveLength(1);
    expect(await guestCodeOf(kit.env, owner)).toBe(code);
    const digest = await guestCodeDigest(kit.env, kit.org.id, 'live', code);
    expect(await passIdOfGuestCode(db(), kit.org.id, 'live', digest, 0)).toBe(pass.id);
    expect(await flag()).not.toBeNull();
  });

  it('leaves a value that is not the pass code as it is and does not finish', async () => {
    await run(db(), "DELETE FROM settings WHERE scope = 'system' AND key = ?", [
      GUEST_AT_REST_DONE,
    ]);
    const { pass } = await legacyGuestPass();
    await run(
      db(),
      "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', 'NOTACODE') WHERE id = ?",
      [pass.id],
    );
    const ctx = createJobContext(kit.env, 'test', { clock: kit.clock });
    await convertGuestCodesAtRest(ctx);
    expect(await sealRows(pass.id)).toHaveLength(0);
    expect(await flag()).toBeNull();
    await run(db(), 'DELETE FROM pass_guest_codes WHERE pass_id = ?', [pass.id]);
  });
});
