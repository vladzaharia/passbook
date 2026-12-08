import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import type { Logger } from '../../platform/log.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { mintGuest } from '../kiosk/guest-test-fixtures.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { GUEST_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { convertGuestLegacy, GUEST_LEGACY_CURSOR, GUEST_LEGACY_DONE } from './guest-legacy-job.ts';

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
  run(db(), "DELETE FROM settings WHERE scope = 'system' AND key IN (?, ?)", [
    GUEST_LEGACY_DONE,
    GUEST_LEGACY_CURSOR,
  ]);
const logged: Array<{ level: string; event: string; data?: Record<string, unknown> }> = [];
const logger = (): Logger => {
  const at = (level: string) => (event: string, data?: Record<string, unknown>) => {
    logged.push({ level, event, data });
  };
  const log: Logger = {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: () => log,
  };
  return log;
};
const jobCtx = (env = kit.env) =>
  createJobContext(env, 'test', { clock: kit.clock, log: logger() });

/** An env whose first read of version JSON runs `after` once it has returned (a change between select and commit). */
function racingEnv(after: () => Promise<unknown>) {
  let fired = false;
  const env = {
    ...kit.env,
    DB: new Proxy(kit.env.DB, {
      get(target, key) {
        const value = Reflect.get(target, key, target);
        if (key !== 'prepare') return typeof value === 'function' ? value.bind(target) : value;
        return (sql: string) => {
          const statement = target.prepare(sql);
          if (!sql.includes('FROM pass_versions') || !sql.includes('pass_json') || fired)
            return statement;
          const bind = statement.bind.bind(statement);
          statement.bind = (...args: unknown[]) => {
            const bound = bind(...args);
            const all = bound.all.bind(bound);
            bound.all = (async () => {
              const result = await all();
              fired = true;
              await after();
              return result;
            }) as typeof bound.all;
            return bound;
          };
          return statement;
        };
      },
    }),
  } as typeof kit.env;
  return { env, fired: () => fired };
}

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
    const race = racingEnv(() =>
      run(db(), 'UPDATE passes SET row_version = row_version + 1 WHERE id = ?', [pass.id]),
    );
    await convertGuestLegacy(jobCtx(race.env));
    expect(race.fired()).toBe(true);
    expect(await texts(pass.id)).toContain(code);
    expect(await flag()).toBeNull();
    await convertGuestLegacy(jobCtx());
    expect(await texts(pass.id)).not.toContain(code);
    expect(await flag()).not.toBeNull();
  });

  it('refuses the mark when the live row was retired after the plan, then empties the code', async () => {
    await resetFlag();
    const { pass, code } = await legacyGuestPass();
    const race = racingEnv(() =>
      run(
        db(),
        "UPDATE pass_quad_codes SET retired_at = 1 WHERE pass_id = ? AND source = 'guest' AND retired_at IS NULL",
        [pass.id],
      ),
    );
    await convertGuestLegacy(jobCtx(race.env));
    expect(race.fired()).toBe(true);
    expect(await texts(pass.id)).toContain(code);
    expect(await flag()).toBeNull();
    await convertGuestLegacy(jobCtx());
    expect(await texts(pass.id)).not.toContain(code);
    expect(await texts(pass.id)).not.toContain(GUEST_CODE_SENTINEL);
    expect(await flag()).not.toBeNull();
  });

  it('removes the code from stored text however it was written', async () => {
    await resetFlag();
    const { pass, code } = await legacyGuestPass();
    const half = Math.floor(code.length / 2);
    const forms = [
      code.toLowerCase(),
      `${code.slice(0, half)} ${code.slice(half)}`,
      `${code.slice(0, half)}-${code.slice(half)}`.toLowerCase(),
      `${code.slice(0, half)}\u2011${code.slice(half)}`,
    ];
    await run(db(), 'UPDATE passes SET pending_pass_json = ? WHERE id = ?', [
      JSON.stringify({ note: `code ${forms[1]} here` }),
      pass.id,
    ]);
    await run(
      db(),
      `UPDATE pass_versions SET pass_json = json_set(pass_json, '$.a', ?, '$.b', ?, '$.c', ?)
       WHERE pass_id = ?`,
      [forms[0], forms[2], forms[3], pass.id],
    );
    await convertGuestLegacy(jobCtx());
    const after = await texts(pass.id);
    for (const form of forms) expect(after.toLowerCase()).not.toContain(form.toLowerCase());
    expect(after.replace(/[\s-]/g, '').toLowerCase()).not.toContain(code.toLowerCase());
    expect(await flag()).not.toBeNull();
  });

  it('scrubs text left under the key an earlier template version used', async () => {
    await resetFlag();
    const { pass } = await legacyGuestPass();
    await renamedTemplateVersion('renamed-current', 'prevNo');
    await oldVersion(pass.id, 'renamed-current', 'prevNo', 'KEPTOLD1');
    await run(
      db(),
      "UPDATE passes SET personalization = json_set(personalization, '$.prevNo', 'KEPTCUR1') WHERE id = ?",
      [pass.id],
    );
    await convertGuestLegacy(jobCtx());
    expect(await texts(pass.id)).not.toContain('KEPTCUR1');
    expect(await texts(pass.id)).not.toContain('KEPTOLD1');
  });

  it('skips a template version whose guest field is not a plain name, and still converts others', async () => {
    await resetFlag();
    const { pass } = await legacyGuestPass();
    await renamedTemplateVersion('quoted-field', 'bad"No');
    await oldVersion(pass.id, 'quoted-field', 'memberNo', 'QUOTED12');
    const other = await legacyGuestPass();
    await convertGuestLegacy(jobCtx());
    expect(await texts(other.pass.id)).not.toContain(other.code);
    expect(await flag()).not.toBeNull();
  });

  it('counts an unreadable pass once, finishes and reports the count', async () => {
    await resetFlag();
    const { pass, code } = await legacyGuestPass();
    await run(db(), "UPDATE pass_versions SET pass_json = 'not json' WHERE pass_id = ?", [pass.id]);
    logged.length = 0;
    const ctx = jobCtx();
    await convertGuestLegacy(ctx);
    expect(await flag()).not.toBeNull();
    const reports = logged.filter((l) => l.event === 'passes.guest_legacy_unreadable');
    expect(reports).toHaveLength(1);
    expect(reports[0]?.data?.count).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(reports)).not.toContain(pass.id);
    const each = logged.filter((l) => l.event === 'passes.guest_legacy_unreadable_pass');
    expect(each.map((l) => l.data?.passId)).toContain(pass.id);
    expect(JSON.stringify(logged)).not.toContain(code);
    await run(
      db(),
      "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', '') WHERE id = ?",
      [pass.id],
    );
  });

  it('revokes the guest code of an unreadable pass at the kiosk and audits it without the code', async () => {
    await resetFlag();
    const { headers } = await pairKiosk(kit, tpl, {
      entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
    });
    const { pass, code } = await legacyGuestPass();
    const screenOf = async () =>
      ((await (await kit.post(headers, '/kiosk/code', { code })).json()) as { screen: string })
        .screen;
    expect(await screenOf()).not.toBe('see_desk');
    await run(db(), "UPDATE pass_versions SET pass_json = 'not json' WHERE pass_id = ?", [pass.id]);
    logged.length = 0;
    await convertGuestLegacy(jobCtx());
    expect(await screenOf()).toBe('see_desk');
    const rows = await all<{ detail: string; actor_type: string }>(
      db(),
      "SELECT detail, actor_type FROM audit_log WHERE action = 'pass.guest_code_retired' AND target_id = ?",
      [pass.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.detail).toBe(JSON.stringify({ reason: 'unreadable' }));
    expect(JSON.stringify(rows)).not.toContain(code);
    expect(logged.find((l) => l.event === 'passes.guest_legacy_unreadable_pass')?.data?.orgId).toBe(
      kit.org.id,
    );
    await run(
      db(),
      "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', '') WHERE id = ?",
      [pass.id],
    );
  });

  it('finishes with more unreadable passes than the old cap of 200', async () => {
    await resetFlag();
    const ids = Array.from({ length: 250 }, (_, i) => `skipped-${i}`);
    await run(
      db(),
      "INSERT INTO settings (scope, key, value, updated_at) VALUES ('system', ?, ?, 0)",
      [GUEST_LEGACY_CURSOR, JSON.stringify({ after: '', skipped: ids, retry: 0 })],
    );
    await convertGuestLegacy(jobCtx());
    expect(await flag()).not.toBeNull();
  });

  it('refuses the code of a pass found unreadable only in the final check, then finishes', async () => {
    await resetFlag();
    const { headers } = await pairKiosk(kit, tpl, {
      entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
    });
    const { pass, code } = await legacyGuestPass();
    const screenOf = async () =>
      ((await (await kit.post(headers, '/kiosk/code', { code })).json()) as { screen: string })
        .screen;
    await run(db(), "UPDATE pass_versions SET pass_json = 'not json' WHERE pass_id = ?", [pass.id]);
    await run(
      db(),
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('system', ?, ?, 0)",
      [GUEST_LEGACY_CURSOR, JSON.stringify({ after: '\uffff', retry: 0 })],
    );
    await convertGuestLegacy(jobCtx());
    expect(await screenOf()).toBe('see_desk');
    expect(await flag()).not.toBeNull();
    await run(
      db(),
      "UPDATE passes SET personalization = json_set(personalization, '$.memberNo', '') WHERE id = ?",
      [pass.id],
    );
  });

  it('finishes with a recorded list of 2,600 ids, past the statement limits, and stores no list', async () => {
    await resetFlag();
    const ids = Array.from(
      { length: 2600 },
      (_, i) => `skipped-${String(i).padStart(4, '0')}-${'x'.repeat(30)}`,
    );
    await run(
      db(),
      "INSERT INTO settings (scope, key, value, updated_at) VALUES ('system', ?, ?, 0)",
      [GUEST_LEGACY_CURSOR, JSON.stringify({ after: '', skipped: ids, retry: 0 })],
    );
    await convertGuestLegacy(jobCtx());
    expect(await flag()).not.toBeNull();
  });

  /** An env whose first read of `passId`'s version JSON throws `error`. */
  function failingEnv(passId: string, error: Error) {
    let thrown = false;
    const env = {
      ...kit.env,
      DB: new Proxy(kit.env.DB, {
        get(target, key) {
          const value = Reflect.get(target, key, target);
          if (key !== 'prepare') return typeof value === 'function' ? value.bind(target) : value;
          return (sql: string) => {
            const statement = target.prepare(sql);
            if (!sql.includes('FROM pass_versions') || !sql.includes('pass_json')) return statement;
            const bind = statement.bind.bind(statement);
            statement.bind = (...args: unknown[]) => {
              if (!thrown && args.includes(passId)) {
                thrown = true;
                throw error;
              }
              return bind(...args);
            };
            return statement;
          };
        },
      }),
    } as typeof kit.env;
    return { env, thrown: () => thrown };
  }
  const unreadableIds = () =>
    logged
      .filter((l) => l.event === 'passes.guest_legacy_unreadable_pass')
      .map((l) => l.data?.passId);

  it('counts a not-found error as unreadable, reports its id and finishes', async () => {
    await resetFlag();
    const { pass } = await legacyGuestPass();
    const failing = failingEnv(pass.id, Object.assign(new Error('gone'), { status: 404 }));
    logged.length = 0;
    await convertGuestLegacy(jobCtx(failing.env));
    expect(failing.thrown()).toBe(true);
    expect(unreadableIds()).toContain(pass.id);
    expect(await flag()).not.toBeNull();
  });

  it('keeps the pass a candidate and the flag unset on a transient database error', async () => {
    await resetFlag();
    const { pass, code } = await legacyGuestPass();
    const failing = failingEnv(pass.id, new Error('D1_ERROR: network connection lost'));
    logged.length = 0;
    await convertGuestLegacy(jobCtx(failing.env));
    expect(failing.thrown()).toBe(true);
    expect(await flag()).toBeNull();
    expect(unreadableIds()).not.toContain(pass.id);
    expect(logged.some((l) => l.event === 'passes.guest_legacy_failed')).toBe(true);
    expect(JSON.stringify(logged)).not.toContain(code);
    await convertGuestLegacy(jobCtx());
    expect(await texts(pass.id)).not.toContain(code);
    expect(await flag()).not.toBeNull();
  });

  it('leaves identifiers and the barcode alone, replaces the code only as a whole token', async () => {
    await resetFlag();
    const { pass, code } = await legacyGuestPass();
    const json = JSON.stringify({
      serialNumber: code,
      authenticationToken: code,
      webServiceURL: `https://example.test/${code}`,
      barcodes: [{ message: code, format: 'PKBarcodeFormatQR' }],
      note: `see ${code}`,
      glued: `X${code}Y`,
      other: `${code}9`,
    });
    await run(db(), 'UPDATE passes SET pending_pass_json = ? WHERE id = ?', [json, pass.id]);
    await convertGuestLegacy(jobCtx());
    const after = JSON.parse(
      (
        await first<{ p: string }>(db(), 'SELECT pending_pass_json AS p FROM passes WHERE id = ?', [
          pass.id,
        ])
      )?.p as string,
    );
    expect(after.serialNumber).toBe(code);
    expect(after.authenticationToken).toBe(code);
    expect(after.webServiceURL).toBe(`https://example.test/${code}`);
    expect(after.barcodes[0].message).toBe(code);
    expect(after.note).not.toContain(code);
    expect(after.glued).toBe(`X${code}Y`);
    expect(after.other).toBe(`${code}9`);
  });

  it.each([
    ['hyphen-field', 'member-no', 'HYPHEN12', true],
    ['dot-field', 'member.no', 'DOTTED12', true],
    ['slash-field', 'back\\no', 'SLASHED1', false],
  ])('guest field named %s: scrubbed %s', async (version, field, value, scrubbed) => {
    await resetFlag();
    const { pass } = await legacyGuestPass();
    await renamedTemplateVersion(version, field);
    await oldVersion(pass.id, version, field, value);
    await convertGuestLegacy(jobCtx());
    expect((await texts(pass.id)).includes(value)).toBe(!scrubbed);
  });

  it('resumes from the saved position and keeps the count between runs', async () => {
    await resetFlag();
    const first = await legacyGuestPass();
    const second = await legacyGuestPass();
    const [low, high] = [first.pass.id, second.pass.id].sort() as [string, string];
    await run(
      db(),
      "INSERT INTO settings (scope, key, value, updated_at) VALUES ('system', ?, ?, 1)",
      [GUEST_LEGACY_CURSOR, JSON.stringify({ after: low, skipped: [], retry: 0 })],
    );
    await convertGuestLegacy(jobCtx());
    const converted = async (id: string) =>
      !(await texts(id)).includes(id === first.pass.id ? first.code : second.code);
    expect(await converted(high)).toBe(true);
    expect(await converted(low)).toBe(false);
    expect(await flag()).toBeNull();
    await convertGuestLegacy(jobCtx());
    expect(await converted(low)).toBe(true);
    expect(await flag()).not.toBeNull();
  });
});
