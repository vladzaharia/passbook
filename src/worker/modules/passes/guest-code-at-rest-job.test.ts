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

  it('scrubs an older version that holds another plaintext code', async () => {
    await run(db(), "DELETE FROM settings WHERE scope = 'system' AND key = ?", [
      GUEST_AT_REST_DONE,
    ]);
    const { pass, code } = await legacyGuestPass();
    await run(
      db(),
      `INSERT INTO pass_versions (pass_id, version, template_version, personalization, pass_json, cause, created_at)
       SELECT pass_id, version + 100, template_version, json_set(personalization, '$.memberNo', 'OLDCODE1'),
         replace(pass_json, ?, 'OLDCODE1'), cause, created_at FROM pass_versions WHERE pass_id = ? LIMIT 1`,
      [code, pass.id],
    );
    const ctx = createJobContext(kit.env, 'test', { clock: kit.clock });
    await convertGuestCodesAtRest(ctx);
    expect(await texts(pass.id)).not.toContain('OLDCODE1');
    expect(await texts(pass.id)).not.toContain(code);
    const old = await first<{ personalization: string }>(
      db(),
      'SELECT personalization FROM pass_versions WHERE pass_id = ? AND version >= 100',
      [pass.id],
    );
    expect(JSON.parse(old?.personalization ?? '{}').memberNo).toBe('');
    expect(await sealRows(pass.id)).toHaveLength(1);
  });

  it('empties a code that has no digest row to seal against and finishes', async () => {
    await run(db(), "DELETE FROM settings WHERE scope = 'system' AND key = ?", [
      GUEST_AT_REST_DONE,
    ]);
    const { pass, code } = await legacyGuestPass();
    await run(
      db(),
      "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', 'DEADCODE') WHERE id = ?",
      [pass.id],
    );
    await run(
      db(),
      "UPDATE pass_versions SET personalization = json_set(personalization, '$.memberNo', 'DEADCODE') WHERE pass_id = ?",
      [pass.id],
    );
    const ctx = createJobContext(kit.env, 'test', { clock: kit.clock });
    await convertGuestCodesAtRest(ctx);
    const row = await first<{ personalization: string }>(
      db(),
      'SELECT personalization FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(JSON.parse(row?.personalization ?? '{}').memberNo).toBe('');
    expect(await texts(pass.id)).not.toContain('DEADCODE');
    expect(await texts(pass.id)).not.toContain(code);
    expect(await sealRows(pass.id)).toHaveLength(0);
    expect(
      await all(db(), 'SELECT 1 FROM pass_guest_codes WHERE pass_id = ?', [pass.id]),
    ).toHaveLength(0);
    expect(await flag()).not.toBeNull();
  });

  /** A copy of the template's version under `version`, its guest role renamed to `field`. */
  async function renamedTemplateVersion(version: string, field: string) {
    await run(
      db(),
      `INSERT INTO template_versions (template_id, version, manifest, pass_json, assets, report, created_at)
       SELECT template_id, ?, json_set(manifest, '$.scan.roles.guestCode', ?), pass_json, assets, report, created_at
       FROM template_versions WHERE template_id = ? LIMIT 1`,
      [version, field, tpl],
    );
  }

  /** An extra history row of the pass on `templateVersion` holding `value` in `field`. */
  async function oldVersion(
    passId: string,
    templateVersion: string | null,
    field: string,
    value: string,
  ) {
    await run(
      db(),
      `INSERT INTO pass_versions (pass_id, version, template_version, personalization, pass_json, cause, created_at)
       SELECT pass_id, version + 100, COALESCE(?, template_version), json_set('{}', '$."' || ? || '"', ?),
         json_set(pass_json, '$.note', 'seen ' || ? || ' here'), cause, created_at
       FROM pass_versions WHERE pass_id = ? LIMIT 1`,
      [templateVersion, field, value, value, passId],
    );
  }

  const oldRow = (passId: string) =>
    first<{ personalization: string; pass_json: string }>(
      db(),
      'SELECT personalization, pass_json FROM pass_versions WHERE pass_id = ? AND version >= 100',
      [passId],
    );
  const resetFlag = () =>
    run(db(), "DELETE FROM settings WHERE scope = 'system' AND key = ?", [GUEST_AT_REST_DONE]);

  it('scrubs an older version by the field its own template version named', async () => {
    await resetFlag();
    const { pass } = await legacyGuestPass();
    await renamedTemplateVersion('renamed-field', 'oldNo');
    await oldVersion(pass.id, 'renamed-field', 'oldNo', 'RENAMED1');
    await convertGuestCodesAtRest(createJobContext(kit.env, 'test', { clock: kit.clock }));
    expect(JSON.stringify(await oldRow(pass.id))).not.toContain('RENAMED1');
    expect(await flag()).not.toBeNull();
  });

  it('scrubs an older version whose template version had a role the template dropped later', async () => {
    await resetFlag();
    const bare = await kit.scanTemplate('Bare card', { actions: [CHECK_IN], access: ACCESS });
    const pass = await kit.scanPass(bare, { plan: 'guest' });
    await run(
      db(),
      `INSERT INTO template_versions (template_id, version, manifest, pass_json, assets, report, created_at)
       SELECT template_id, 'had-role', json_set(manifest, '$.scan.roles.guestCode', 'memberNo'), pass_json,
         assets, report, created_at FROM template_versions WHERE template_id = ? LIMIT 1`,
      [bare],
    );
    await oldVersion(pass.id, 'had-role', 'memberNo', 'DROPPED1');
    await convertGuestCodesAtRest(createJobContext(kit.env, 'test', { clock: kit.clock }));
    expect(JSON.stringify(await oldRow(pass.id))).not.toContain('DROPPED1');
    expect(await flag()).not.toBeNull();
  });

  it('blanks a short value in its field alone, leaving other text', async () => {
    await resetFlag();
    const { pass } = await legacyGuestPass();
    await oldVersion(pass.id, null, 'memberNo', 'ab1');
    await convertGuestCodesAtRest(createJobContext(kit.env, 'test', { clock: kit.clock }));
    const old = await oldRow(pass.id);
    expect(JSON.parse(old?.personalization ?? '{}').memberNo).toBe('');
    expect(old?.pass_json).toContain('seen ab1 here');
    expect(await flag()).not.toBeNull();
  });

  it('puts the mark in the field of a pass that holds both plaintext and a seal', async () => {
    await resetFlag();
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    const owner = { id: pass.id, orgId: kit.org.id };
    const code = await guestCodeOf(kit.env, owner);
    await run(
      db(),
      "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', ?) WHERE id = ?",
      [code, pass.id],
    );
    await run(
      db(),
      "UPDATE pass_versions SET personalization = json_set(personalization, '$.memberNo', ?) WHERE pass_id = ?",
      [code, pass.id],
    );
    await convertGuestCodesAtRest(createJobContext(kit.env, 'test', { clock: kit.clock }));
    const row = await first<{ personalization: string }>(
      db(),
      'SELECT personalization FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(JSON.parse(row?.personalization ?? '{}').memberNo).toBe(GUEST_CODE_SENTINEL);
    expect(await texts(pass.id)).not.toContain(code);
    expect(await sealRows(pass.id)).toHaveLength(1);
    expect(await guestCodeOf(kit.env, owner)).toBe(code);
    expect(await flag()).not.toBeNull();
  });

  it('is a no-op on a rerun', async () => {
    await run(db(), "DELETE FROM settings WHERE scope = 'system' AND key = ?", [
      GUEST_AT_REST_DONE,
    ]);
    const { pass } = await legacyGuestPass();
    const ctx = createJobContext(kit.env, 'test', { clock: kit.clock });
    await convertGuestCodesAtRest(ctx);
    const first = await texts(pass.id);
    await run(db(), "DELETE FROM settings WHERE scope = 'system' AND key = ?", [
      GUEST_AT_REST_DONE,
    ]);
    await convertGuestCodesAtRest(ctx);
    expect(await texts(pass.id)).toBe(first);
    expect(await sealRows(pass.id)).toHaveLength(1);
    expect(await flag()).not.toBeNull();
  });

  it('refuses a pass that changed between select and commit, then converts it', async () => {
    await run(db(), "DELETE FROM settings WHERE scope = 'system' AND key = ?", [
      GUEST_AT_REST_DONE,
    ]);
    const { pass, code } = await legacyGuestPass();
    let bumped = false;
    const racing = {
      ...kit.env,
      DB: new Proxy(kit.env.DB, {
        get(target, key) {
          const value = Reflect.get(target, key, target);
          if (key !== 'prepare') return typeof value === 'function' ? value.bind(target) : value;
          return (sql: string) => {
            const statement = target.prepare(sql);
            if (!sql.includes('FROM pass_versions') || !sql.includes('pass_json') || bumped)
              return statement;
            const bind = statement.bind.bind(statement);
            statement.bind = (...args: unknown[]) => {
              const bound = bind(...args);
              const all = bound.all.bind(bound);
              bound.all = (async () => {
                const result = await all();
                bumped = true;
                await run(target, 'UPDATE passes SET row_version = row_version + 1 WHERE id = ?', [
                  pass.id,
                ]);
                return result;
              }) as typeof bound.all;
              return bound;
            };
            return statement;
          };
        },
      }),
    } as typeof kit.env;
    await convertGuestCodesAtRest(createJobContext(racing, 'test', { clock: kit.clock }));
    expect(bumped).toBe(true);
    expect(await texts(pass.id)).toContain(code);
    expect(await flag()).toBeNull();
    await convertGuestCodesAtRest(createJobContext(kit.env, 'test', { clock: kit.clock }));
    expect(await texts(pass.id)).not.toContain(code);
    expect(await sealRows(pass.id)).toHaveLength(1);
    expect(await flag()).not.toBeNull();
  });
});
