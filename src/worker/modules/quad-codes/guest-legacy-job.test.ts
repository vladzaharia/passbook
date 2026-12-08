import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { mintGuest } from '../kiosk/guest-test-fixtures.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { convertGuestLegacy, GUEST_LEGACY_DONE } from './guest-legacy-job.ts';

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

const db = () => kit.env.DB;
const flag = () =>
  first(db(), "SELECT value FROM settings WHERE scope = 'system' AND key = ?", [GUEST_LEGACY_DONE]);
const resetFlag = () =>
  run(db(), "DELETE FROM settings WHERE scope = 'system' AND key = ?", [GUEST_LEGACY_DONE]);
const jobCtx = (env = kit.env) => createJobContext(env, 'test', { clock: kit.clock });

/** Puts `value` in the pass's input and its versions' input and JSON, as the earlier writers left it. */
async function plant(passId: string, value: string) {
  await run(
    db(),
    "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', ?) WHERE id = ?",
    [value, passId],
  );
  await run(
    db(),
    `UPDATE pass_versions SET personalization = json_set(personalization, '$.memberNo', ?),
       pass_json = replace(pass_json, ?, ?) WHERE pass_id = ?`,
    [value, GUEST_CODE_SENTINEL, value, passId],
  );
}

/** A guest pass with a live row whose code sits in the stored texts. */
async function legacyGuestPass() {
  const pass = await kit.scanPass(tpl, { plan: 'guest' });
  const code = await mintGuest(kit, pass);
  await plant(pass.id, code);
  return { pass, code };
}

const texts = async (id: string) =>
  JSON.stringify([
    await all(db(), 'SELECT personalization, pending_pass_json FROM passes WHERE id = ?', [id]),
    await all(db(), 'SELECT personalization, pass_json FROM pass_versions WHERE pass_id = ?', [id]),
  ]);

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

describe('convertGuestLegacy', () => {
  it('puts the mark in place of the code of a pass with a live row', async () => {
    await resetFlag();
    const { pass, code } = await legacyGuestPass();
    expect(await texts(pass.id)).toContain(code);
    await convertGuestLegacy(jobCtx());
    expect(await texts(pass.id)).not.toContain(code);
    expect(await texts(pass.id)).toContain(GUEST_CODE_SENTINEL);
    expect(await flag()).not.toBeNull();
  });

  it('empties the code of a pass with no live row', async () => {
    await resetFlag();
    const pass = await kit.scanPass(tpl, { plan: 'guest' });
    await run(
      db(),
      "UPDATE pass_quad_codes SET retired_at = 1 WHERE pass_id = ? AND source = 'guest'",
      [pass.id],
    );
    await plant(pass.id, 'DEADCODE');
    await convertGuestLegacy(jobCtx());
    const row = await first<{ personalization: string }>(
      db(),
      'SELECT personalization FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(JSON.parse(row?.personalization ?? '{}').memberNo).toBe('');
    expect(await texts(pass.id)).not.toContain('DEADCODE');
    expect(await flag()).not.toBeNull();
  });

  it('scrubs an older version that holds another code', async () => {
    await resetFlag();
    const { pass, code } = await legacyGuestPass();
    await oldVersion(pass.id, null, 'memberNo', 'OLDCODE1');
    await convertGuestLegacy(jobCtx());
    expect(await texts(pass.id)).not.toContain('OLDCODE1');
    expect(await texts(pass.id)).not.toContain(code);
    expect(JSON.parse((await oldRow(pass.id))?.personalization ?? '{}').memberNo).toBe('');
  });

  it('scrubs an older version by the field its own template version named', async () => {
    await resetFlag();
    const { pass } = await legacyGuestPass();
    await renamedTemplateVersion('renamed-field', 'oldNo');
    await oldVersion(pass.id, 'renamed-field', 'oldNo', 'RENAMED1');
    await convertGuestLegacy(jobCtx());
    expect(JSON.stringify(await oldRow(pass.id))).not.toContain('RENAMED1');
    expect(await flag()).not.toBeNull();
  });

  it('scrubs a version whose template version had a role the template dropped later', async () => {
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
    await convertGuestLegacy(jobCtx());
    expect(JSON.stringify(await oldRow(pass.id))).not.toContain('DROPPED1');
    expect(await flag()).not.toBeNull();
  });

  it('blanks a short value in its field alone, leaving other text', async () => {
    await resetFlag();
    const { pass } = await legacyGuestPass();
    await oldVersion(pass.id, null, 'memberNo', 'ab1');
    await convertGuestLegacy(jobCtx());
    const old = await oldRow(pass.id);
    expect(JSON.parse(old?.personalization ?? '{}').memberNo).toBe('');
    expect(old?.pass_json).toContain('seen ab1 here');
  });

  it('is a no-op on a rerun', async () => {
    await resetFlag();
    const { pass } = await legacyGuestPass();
    await convertGuestLegacy(jobCtx());
    const first = await texts(pass.id);
    await resetFlag();
    await convertGuestLegacy(jobCtx());
    expect(await texts(pass.id)).toBe(first);
    expect(await flag()).not.toBeNull();
  });

  it('refuses a pass that changed between select and commit, then converts it', async () => {
    await resetFlag();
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
    await convertGuestLegacy(jobCtx(racing));
    expect(bumped).toBe(true);
    expect(await texts(pass.id)).toContain(code);
    expect(await flag()).toBeNull();
    await convertGuestLegacy(jobCtx());
    expect(await texts(pass.id)).not.toContain(code);
    expect(await flag()).not.toBeNull();
  });
});
