import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, TEST_NOW } from '../../../../test/helpers/index.ts';
import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import { first, run } from '../../platform/db.ts';
import type { Pass } from '../passes/repo-map.ts';
import { printCodeOf, printCodeRef } from '../prints/codes.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(async () => {
  await setupActionFixture();
  await run(
    kit.env.DB,
    "INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', 'print.enabled', 'true', 'test', 1)",
  );
  clearSettingsCache(kit.env.DB);
});
afterEach(() => kit.clock.set(TEST_NOW));

const CHECK_IN = { id: 'check_in', label: 'Check in', kind: 'check_in' } as const;

/** A desk at a door whose scanner holds this set (none: nothing stored anywhere). */
async function door(set?: AcceptedCodeKind[], template?: AcceptedCodeKind[]) {
  const tpl = await kit.scanTemplate('Accepted', {
    actions: [CHECK_IN],
    ...(template ? { acceptedCodes: template } : {}),
  });
  const scanner = await kit.scanner({
    templateIds: [tpl],
    ...(set ? { settings: { checkIn: { acceptedCodes: set } } } : {}),
  });
  return { tpl, headers: scanner.headers };
}

async function addPrint(pass: Pass): Promise<string> {
  const id = kit.fx.ids.id();
  const code = await printCodeOf(kit.env, {
    id,
    passId: pass.id,
    orgId: pass.orgId,
    mode: pass.mode,
  });
  const hash = await printCodeRef(kit.env, pass.orgId, pass.mode, code);
  await run(
    kit.env.DB,
    `INSERT INTO pass_prints (id, pass_id, org_id, mode, print_code_hash, roster_hash, generation, status, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, 'active', 'test', 1)`,
    [id, pass.id, pass.orgId, pass.mode, hash, id.replace(/-/g, '').slice(0, 32)],
  );
  await run(
    kit.env.DB,
    `INSERT INTO pass_channels (pass_id, org_id, mode, template_id, channel, override, set_by, set_at) VALUES (?, ?, ?, ?, 'paper', 'on', 'test', 1)`,
    [pass.id, pass.orgId, pass.mode, pass.templateId],
  );
  return code;
}

const scanRow = (scanId: string) =>
  first<{ pass_id: string | null; reason: string | null }>(
    kit.env.DB,
    'SELECT pass_id, reason FROM scans WHERE id = ?',
    [scanId],
  );

/** A refusal the set caused names no pass, holder or template. */
async function expectBare(o: Awaited<ReturnType<typeof out>>, pass: Pass, reason: string) {
  expect(o).toMatchObject({ kind: 'refused', reason });
  expect(JSON.stringify(o)).not.toContain(pass.id);
  expect(o.card ?? null).toBeNull();
  expect(o.template ?? null).toBeNull();
  expect((await scanRow(o.scanId ?? ''))?.pass_id ?? null).toBeNull();
}

describe('defaults: no set stored anywhere', () => {
  it('takes every kind the door took before', async () => {
    const { tpl, headers } = await door();
    const rolling = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, rolling);
    const live = await act(headers, { code: await seeded.code('G'), method: 'camera' });
    expect((await out(live)).kind).toBe('ok');
    const printed = await kit.scanPass(tpl);
    const code = await addPrint(printed);
    expect((await out(await act(headers, { code, method: 'camera' }))).kind).toBe('ok');
    const typed = await kit.scanPass(tpl);
    const typedCode = await addPrint(typed);
    expect((await out(await act(headers, { code: typedCode, method: 'manual' }))).kind).toBe('ok');
    const plain = await kit.scanPass(tpl);
    expect((await out(await act(headers, codeOf(plain)))).kind).toBe('ok');
  });

  it('keeps the static code of a LiveCode pass refused as before', async () => {
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    expect(await out(await act(headers, codeOf(pass)))).toMatchObject({ reason: 'rolling_static' });
  });
});

describe('a scanner set', () => {
  it('refuses a print code the set leaves out, with no identity', async () => {
    const { tpl, headers } = await door(['live']);
    const pass = await kit.scanPass(tpl);
    const code = await addPrint(pass);
    await expectBare(
      await out(await act(headers, { code, method: 'camera' })),
      pass,
      'code_not_accepted',
    );
  });

  it('refuses a typed print code where only the scanned one is accepted, and the reverse', async () => {
    const scanned = await door(['print']);
    const a = await kit.scanPass(scanned.tpl);
    const aCode = await addPrint(a);
    await expectBare(
      await out(await act(scanned.headers, { code: aCode, method: 'manual' })),
      a,
      'code_not_accepted',
    );
    expect((await out(await act(scanned.headers, { code: aCode, method: 'camera' }))).kind).toBe(
      'ok',
    );
    const typed = await door(['typed']);
    const b = await kit.scanPass(typed.tpl);
    const bCode = await addPrint(b);
    await expectBare(
      await out(await act(typed.headers, { code: bCode, method: 'camera' })),
      b,
      'code_not_accepted',
    );
    expect((await out(await act(typed.headers, { code: bCode, method: 'manual' }))).kind).toBe(
      'ok',
    );
  });

  it('refuses a LiveCode the set leaves out', async () => {
    const { tpl, headers } = await door(['print']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    await expectBare(
      await out(await act(headers, { code: await seeded.code('G'), method: 'camera' })),
      pass,
      'code_not_accepted',
    );
  });

  it('answers a stale LiveCode code_expired where live is accepted, else code_not_accepted', async () => {
    const live = await door(['live', 'print']);
    const a = await kit.scanPass(live.tpl);
    const seededA = await seedRolling(kit, a);
    const stale = await seededA.code('G', kit.clock.now() - 40 * 600_000);
    await expectBare(
      await out(await act(live.headers, { code: stale, method: 'camera' })),
      a,
      'code_expired',
    );
    const noLive = await door(['print']);
    const b = await kit.scanPass(noLive.tpl);
    const seededB = await seedRolling(kit, b);
    const staleB = await seededB.code('G', kit.clock.now() - 40 * 600_000);
    await expectBare(
      await out(await act(noLive.headers, { code: staleB, method: 'camera' })),
      b,
      'code_not_accepted',
    );
  });

  it('keeps a void ahead of the kind check', async () => {
    const { tpl, headers } = await door(['live']);
    const pass = await kit.scanPass(tpl);
    const code = await addPrint(pass);
    await run(kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]);
    expect(await out(await act(headers, { code, method: 'camera' }))).toMatchObject({
      reason: 'voided',
    });
  });
});

describe('void ordering and the preview', () => {
  it('a stale LiveCode on a voided pass reveals nothing about the pass', async () => {
    const { tpl, headers } = await door(['live']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const stale = await seeded.code('G', kit.clock.now() - 40 * 600_000);
    await run(kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [pass.id]);
    expect(await out(await act(headers, { code: stale, method: 'camera' }))).toMatchObject({
      reason: 'not_found',
    });
  });

  it('resolve answers the same reason as act', async () => {
    const { tpl, headers } = await door(['live']);
    const pass = await kit.scanPass(tpl);
    const code = await addPrint(pass);
    const res = await kit.post(headers, '/resolve', {
      idempotencyKey: key(),
      input: { code, method: 'camera' },
      clientTs: kit.clock.now(),
    });
    expect(await out(res)).toMatchObject({ kind: 'refused', reason: 'code_not_accepted' });
  });
});

describe('the pass side and the door side', () => {
  it('intersect: a template set and a scanner set with nothing in common refuse every kind', async () => {
    const { tpl, headers } = await door(['live'], ['print']);
    const pass = await kit.scanPass(tpl);
    const code = await addPrint(pass);
    await expectBare(
      await out(await act(headers, { code, method: 'camera' })),
      pass,
      'code_not_accepted',
    );
  });

  it('takes the template set alone when the scanner has none', async () => {
    const { tpl, headers } = await door(undefined, ['print']);
    const pass = await kit.scanPass(tpl);
    const code = await addPrint(pass);
    expect((await out(await act(headers, { code, method: 'camera' }))).kind).toBe('ok');
    const rolling = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, rolling);
    await expectBare(
      await out(await act(headers, { code: await seeded.code('G'), method: 'camera' })),
      rolling,
      'code_not_accepted',
    );
  });

  it('narrows its template with the pass own set', async () => {
    const { tpl, headers } = await door(undefined, ['live', 'print']);
    const pass = await kit.scanPass(tpl);
    const code = await addPrint(pass);
    await run(
      kit.env.DB,
      `INSERT OR REPLACE INTO pass_check_in (pass_id, org_id, rules, updated_at) VALUES (?, ?, '{"acceptedCodes":["print"]}', 1)`,
      [pass.id, pass.orgId],
    );
    expect((await out(await act(headers, { code, method: 'camera' }))).kind).toBe('ok');
  });
});

describe('outcome code and liveCode', () => {
  it('sets liveCode only on a pass with LiveCode on', async () => {
    const { tpl, headers } = await door();
    const rolling = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, rolling);
    const verified = await out(
      await act(headers, { code: await seeded.code('G'), method: 'camera' }),
    );
    expect(verified).toMatchObject({ code: 'live', liveCode: 'verified' });
    const other = await kit.scanPass(tpl);
    await seedRolling(kit, other);
    const code = await addPrint(other);
    expect(await out(await act(headers, { code, method: 'camera' }))).toMatchObject({
      code: 'print',
      liveCode: 'other',
    });
    const plain = await kit.scanPass(tpl);
    const plainOut = await out(await act(headers, codeOf(plain)));
    expect(plainOut.code).toBe('static');
    expect(plainOut.liveCode).toBeUndefined();
  });

  it('never sets liveCode on a code that is not found or on a set refusal', async () => {
    const { tpl, headers } = await door(['live']);
    const missing = await out(await act(headers, { code: 'NOSUCHCODE0', method: 'camera' }));
    expect(missing.reason).toBe('not_found');
    expect(missing.code).toBeDefined();
    expect(missing.liveCode).toBeUndefined();
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    const code = await addPrint(pass);
    const refused = await out(await act(headers, { code, method: 'camera' }));
    expect(refused).toMatchObject({ reason: 'code_not_accepted', code: 'print' });
    expect(refused.liveCode).toBeUndefined();
  });
});

describe('Look up on a LiveCode pass', () => {
  const pick = (pass: Pass) => ({ passId: pass.id, method: 'manual' as const });

  it('asks for approval when the set holds only dynamic kinds', async () => {
    const { tpl, headers } = await door(['live', 'secure-nfc']);
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    expect(await out(await act(headers, pick(pass)))).toMatchObject({
      kind: 'heads_up',
      reason: 'needs_approval',
    });
  });

  it('is unchanged when the set holds a static kind, with no set, or without LiveCode', async () => {
    const mixed = await door(['live', 'print']);
    const a = await kit.scanPass(mixed.tpl);
    await seedRolling(kit, a);
    expect((await out(await act(mixed.headers, pick(a)))).reason).not.toBe('needs_approval');
    const dflt = await door();
    const b = await kit.scanPass(dflt.tpl);
    await seedRolling(kit, b);
    expect((await out(await act(dflt.headers, pick(b)))).reason).not.toBe('needs_approval');
    const dyn = await door(['live', 'secure-nfc']);
    const c = await kit.scanPass(dyn.tpl);
    expect((await out(await act(dyn.headers, pick(c)))).reason).not.toBe('needs_approval');
  });
});

describe('another org', () => {
  it('answers a foreign pass print code not_found, whatever the set, never code_not_accepted', async () => {
    const foreign = await makeOrg(kit.fx);
    const otherTpl = await kit.scanTemplate(
      'Foreign accepted',
      { actions: [CHECK_IN] },
      { orgId: foreign.id },
    );
    const theirs = await kit.scanPass(otherTpl, {}, { orgId: foreign.id });
    const code = await addPrint(theirs);
    for (const set of [['live'], ['print'], undefined] as (AcceptedCodeKind[] | undefined)[]) {
      const { headers } = await door(set);
      const o = await out(await act(headers, { code, method: 'camera' }));
      expect(o).toMatchObject({ kind: 'refused', reason: 'not_found' });
      expect(JSON.stringify(o)).not.toContain(theirs.id);
    }
  });
});

describe('the org default', () => {
  const putOrg = async (kinds: AcceptedCodeKind[] | null) => {
    await run(kit.env.DB, "DELETE FROM settings WHERE scope = ? AND key = 'scan.acceptedCodes'", [
      `org:${kit.org.id}`,
    ]);
    if (kinds)
      await run(
        kit.env.DB,
        "INSERT INTO settings (scope, key, value, updated_by, updated_at) VALUES (?, 'scan.acceptedCodes', ?, 'test', 1)",
        [`org:${kit.org.id}`, JSON.stringify(kinds)],
      );
    clearSettingsCache(kit.env.DB);
  };
  afterEach(() => putOrg(null));

  it('refuses a kind the org leaves out', async () => {
    await putOrg(['live']);
    const { tpl, headers } = await door();
    const pass = await kit.scanPass(tpl);
    const code = await addPrint(pass);
    await expectBare(
      await out(await act(headers, { code, method: 'camera' })),
      pass,
      'code_not_accepted',
    );
  });

  it('intersects with a door set: a kind the org leaves out stays refused', async () => {
    await putOrg(['live']);
    const { tpl, headers } = await door(['print']);
    const pass = await kit.scanPass(tpl);
    const code = await addPrint(pass);
    await expectBare(
      await out(await act(headers, { code, method: 'camera' })),
      pass,
      'code_not_accepted',
    );
  });

  it('takes a kind the org and the door both hold', async () => {
    await putOrg(['live', 'print']);
    const { tpl, headers } = await door(['print']);
    const pass = await kit.scanPass(tpl);
    const code = await addPrint(pass);
    expect((await out(await act(headers, { code, method: 'camera' }))).kind).toBe('ok');
  });
});
