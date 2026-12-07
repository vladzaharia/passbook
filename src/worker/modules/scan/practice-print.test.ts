import { expect, it } from 'vitest';

import { makeOrg } from '../../../../test/helpers/index.ts';
import type { ScanInput } from '../../../shared/contracts/scan-act.ts';
import { practiceCodeDigest } from '../../../shared/contracts/scan-practice-kit.ts';
import { all, first, run } from '../../platform/db.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import type { ScanActor } from './actor.ts';
import { resetDeviceKit, syncDeviceKit } from './practice-device.ts';
import { practicePrintCodes } from './practice-kit.ts';
import { body } from './practice-livecode-test-fixtures.ts';
import { practicePrintAliasOf } from './practice-print-alias.ts';
import {
  headers,
  liveSession,
  releasedTemplate,
  staffMember,
  sync,
} from './practice-test-fixtures.ts';
import { byScanCodeStmt } from './repo-lookup-code.ts';
import { kit, setupPairingAuthorityFixture } from './repo-pairing-authority-split-test-fixtures.ts';
import { PRINT_SLOT } from './repo-practice-print.ts';

setupPairingAuthorityFixture();

const PER_STAFF_PERSONAS = ['p1', 'p9'];

async function prepared() {
  // Earlier cases' staff would raise the spare target and make every sync sign more passes.
  await run(
    kit.env.DB,
    `UPDATE scan_staff SET disabled_at=1 WHERE org_id=? AND disabled_at IS NULL`,
    [kit.org.id],
  );
  const live = await liveSession();
  const { body: kitBody } = await sync(await headers(), live);
  await run(
    kit.env.DB,
    `UPDATE scanning_sessions SET settings=json_set(settings,'$.staffSignIn',json('true')) WHERE id=?`,
    [kitBody.testSessionId],
  );
  return { live, testSessionId: kitBody.testSessionId };
}

/** A Test scanner paired to the mirror, with the person signed in. */
async function trainee(
  testSessionId: string,
  name: string,
  mode: 'live' | 'test' = 'test',
  extra: Record<string, unknown> = {},
) {
  const staffId = await staffMember(name);
  const device = await kit.scanner({ mode, staffId, settings: { staffSignIn: true, ...extra } });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [testSessionId, device.id],
  );
  const actor = {
    principal: 'scanner',
    orgId: kit.org.id,
    mode: 'test',
    actor: { type: 'scanner', id: device.id },
    staff: { id: staffId, role: 'door' },
    terminal: false,
    scanningSession: { id: testSessionId, status: 'active', updatedAt: 0 },
  } as unknown as ScanActor;
  return { staffId, device, actor };
}

const printCode = async (live: string, persona: string) =>
  (await practicePrintCodes(kit.ctx, kit.org.id, live, null)).find((c) => c.personaId === persona)
    ?.scanCode ?? '';

const send = (
  headers: Record<string, string>,
  code: string,
  path = '/actions',
  method: 'camera' | 'manual' = 'camera',
) =>
  kit.post(headers, path, {
    ...body({ code, method }),
    ...(path === '/actions' ? { actionId: 'auto' } : {}),
  });

const scan = async (
  headers: Record<string, string>,
  code: string,
  path = '/actions',
  method: 'camera' | 'manual' = 'camera',
) => {
  const res = await send(headers, code, path, method);
  if (res.status !== 200) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as { kind: string; reason?: string; pass?: { id?: string } };
};

const rowsOf = (live: string, persona: string, where = '1=1') =>
  all<{ pass_id: string; staff_id: string | null; slot: number; archived_at: number | null }>(
    kit.env.DB,
    `SELECT pass_id,staff_id,slot,archived_at FROM scan_practice_passes
     WHERE live_session_id=? AND persona_id=? AND ${where}`,
    [live, persona],
  );

it('prints codes for the per-person personas with no person, one print pass each at slot -1', async () => {
  const { live } = await prepared();
  const codes = await practicePrintCodes(kit.ctx, kit.org.id, live, null);
  for (const persona of PER_STAFF_PERSONAS) {
    expect(codes.filter((c) => c.personaId === persona)).toHaveLength(1);
    expect(codes.find((c) => c.personaId === persona)?.staffId).toBeNull();
    expect(await rowsOf(live, persona, `slot=${PRINT_SLOT}`)).toHaveLength(1);
  }
  const again = await sync(await headers(), live);
  expect(again.status).toBe(200);
  for (const persona of PER_STAFF_PERSONAS)
    expect(await rowsOf(live, persona, `slot=${PRINT_SLOT}`)).toHaveLength(1);
  expect(await printCode(live, 'p1')).toBe(codes.find((c) => c.personaId === 'p1')?.scanCode);
});

it('the device kit view lists a digest for the print code of P1 and P9', async () => {
  const { live } = await prepared();
  const { body: view } = await sync(await headers(), live);
  for (const persona of PER_STAFF_PERSONAS) {
    const digest = await practiceCodeDigest(view.codeSalt, await printCode(live, persona));
    const shown = view.passes.filter((p) => p.personaId === persona && p.staffId === null);
    expect(shown.map((p) => p.codeDigest)).toEqual([digest]);
  }
  const staffId = await staffMember('Lou');
  const own = (await sync(await headers(), live, staffId)).body;
  expect(
    own.passes
      .filter((p) => p.staffId === staffId)
      .map((p) => p.personaId)
      .sort(),
  ).toEqual(PER_STAFF_PERSONAS);
});

it('a voided print pass is not listed in the kit view or on the print sheet', async () => {
  const { live } = await prepared();
  const [voided] = await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`);
  await run(kit.env.DB, 'UPDATE scan_practice_passes SET voided_at=1 WHERE pass_id=?', [
    voided?.pass_id ?? '',
  ]);
  const { body: view } = await sync(await headers(), live);
  const sheet = await practicePrintCodes(kit.ctx, kit.org.id, live, null);
  const digest = await practiceCodeDigest(view.codeSalt, await printCode(live, 'p1'));
  expect(view.passes.filter((p) => p.personaId === 'p1' && p.staffId === null)).not.toContainEqual(
    expect.objectContaining({ codeDigest: digest }),
  );
  expect(sheet.some((c) => c.passId === voided?.pass_id)).toBe(false);
});

it('a person-scoped print never carries the print pass', async () => {
  const { live } = await prepared();
  const staffId = await staffMember('Own');
  await sync(await headers(), live, staffId);
  const codes = await practicePrintCodes(kit.ctx, kit.org.id, live, staffId);
  const printPass = await first<{ pass_id: string }>(
    kit.env.DB,
    "SELECT pass_id FROM scan_practice_passes WHERE live_session_id=? AND persona_id='p1' AND slot=-1",
    [live],
  );
  expect(codes.map((c) => c.passId)).not.toContain(printPass?.pass_id);
});

it('a claim and a chapter-start reset leave the print pass alone', async () => {
  const { live, testSessionId } = await prepared();
  const before = await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`);
  const code = await printCode(live, 'p1');
  const a = await trainee(testSessionId, 'Ada');
  const owned = async () =>
    (await rowsOf(live, 'p1', `staff_id='${a.staffId}' AND archived_at IS NULL`))[0];
  await syncDeviceKit(kit.ctx, a.actor);
  const first1 = await owned();
  expect(first1?.slot).toBe(0);
  expect(first1?.pass_id).not.toBe(before[0]?.pass_id);
  await resetDeviceKit(kit.ctx, a.actor, 'ins_outs');
  await resetDeviceKit(kit.ctx, a.actor, 'ins_outs');
  expect((await owned())?.pass_id).not.toBe(first1?.pass_id);
  expect(await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`)).toEqual(before);
  expect(await printCode(live, 'p1')).toBe(code);
  // Claims draw only slot > 0: every claimed row came from a spare.
  expect(
    await rowsOf(live, 'p1', `staff_id IS NOT NULL AND pass_id='${before[0]?.pass_id}'`),
  ).toEqual([]);
});

it('lookup still finds the printed pass after a claim and a reset', async () => {
  const { live, testSessionId } = await prepared();
  const a = await trainee(testSessionId, 'Bea');
  await syncDeviceKit(kit.ctx, a.actor);
  await resetDeviceKit(kit.ctx, a.actor, 'ins_outs');
  const code = await printCode(live, 'p1');
  expect(
    await byScanCodeStmt(kit.env.DB, kit.org.id, await scanCodeDigest(code), 'test').first(),
  ).not.toBeNull();
});

it('two trainees each scan the printed P1: their own Green, then their own Already in', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  const a = await trainee(testSessionId, 'Cy');
  const b = await trainee(testSessionId, 'Di');
  const aFirst = await scan(a.device.headers, code);
  const bFirst = await scan(b.device.headers, code);
  expect(aFirst.kind).toBe('ok');
  expect(bFirst.kind).toBe('ok');
  const aSecond = await scan(a.device.headers, code);
  const bSecond = await scan(b.device.headers, code);
  for (const second of [aSecond, bSecond]) expect(second.kind).not.toBe('ok');
  expect(aSecond.reason).toBeTruthy();
  expect(aSecond.reason).toBe(bSecond.reason);
  expect(aSecond.kind).toBe(bSecond.kind);
  // Each scan landed on that person's own pass, never on the print pass.
  const printId = (await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`))[0]?.pass_id;
  const scanned = await all<{ pass_id: string; staff_id: string }>(
    kit.env.DB,
    "SELECT pass_id,staff_id FROM scans WHERE mode='test' AND session_id=? ORDER BY at",
    [testSessionId],
  );
  expect(scanned.map((s) => s.pass_id)).not.toContain(printId);
  for (const t of [a, b]) {
    const own = (await rowsOf(live, 'p1', `staff_id='${t.staffId}' AND archived_at IS NULL`))[0];
    expect(
      scanned.filter((s) => s.staff_id === t.staffId).every((s) => s.pass_id === own?.pass_id),
    ).toBe(true);
  }
  // resolve answers the same way.
  const resolved = await scan(a.device.headers, code, '/resolve');
  expect(resolved.kind).not.toBe('ok');
});

it('a typed read of the printed code maps to the own pass too, on resolve and act', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  const t = await trainee(testSessionId, 'Typed');
  const typed = (path: '/resolve' | '/actions') => scan(t.device.headers, code, path, 'manual');
  expect((await typed('/resolve')).kind).toBe('ready');
  const own = (await rowsOf(live, 'p1', `staff_id='${t.staffId}' AND archived_at IS NULL`))[0];
  expect(own?.slot).toBe(0);
  expect((await typed('/actions')).kind).toBe('ok');
  const printId = (await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`))[0]?.pass_id;
  const rows = await all<{ pass_id: string; method: string }>(
    kit.env.DB,
    'SELECT pass_id,method FROM scans WHERE session_id=? AND staff_id=?',
    [testSessionId, t.staffId],
  );
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((r) => r.pass_id === own?.pass_id && r.pass_id !== printId)).toBe(true);
  expect(rows.map((r) => r.method)).toContain('manual');
  expect((await typed('/actions')).kind).not.toBe('ok');
});

it('a chapter reset gives the person a fresh Green on the printed code', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  const a = await trainee(testSessionId, 'Eli');
  expect((await scan(a.device.headers, code)).kind).toBe('ok');
  expect((await scan(a.device.headers, code)).kind).not.toBe('ok');
  await resetDeviceKit(kit.ctx, a.actor, 'ins_outs');
  expect((await scan(a.device.headers, code)).kind).toBe('ok');
});

it('scans the print pass as itself when nobody is signed in', async () => {
  const { live, testSessionId } = await prepared();
  await run(
    kit.env.DB,
    `UPDATE scanning_sessions SET settings=json_set(settings,'$.staffSignIn',json('false')) WHERE id=?`,
    [testSessionId],
  );
  const code = await printCode(live, 'p1');
  const device = await kit.scanner({ mode: 'test' });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [testSessionId, device.id],
  );
  const before = await rowsOf(live, 'p1', 'staff_id IS NOT NULL');
  expect((await scan(device.headers, code)).kind).toBe('ok');
  expect((await scan(device.headers, code)).kind).not.toBe('ok');
  expect(await rowsOf(live, 'p1', 'staff_id IS NOT NULL')).toEqual(before);
});

it('never maps in Live, with a person signed in', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  const t = await trainee(testSessionId, 'Fay');
  const input = { code, method: 'camera' } as unknown as ScanInput;
  const before = await rowsOf(live, 'p1', 'staff_id IS NOT NULL');
  const liveActor = { ...t.actor, mode: 'live' } as ScanActor;
  expect(await practicePrintAliasOf(kit.ctx, liveActor, input)).toBeNull();
  const admin = { ...t.actor, principal: 'admin' } as ScanActor;
  expect(await practicePrintAliasOf(kit.ctx, admin, input)).toBeNull();
  expect(await practicePrintAliasOf(kit.ctx, t.actor, input, { sessionId: live })).toBeNull();
  expect(await rowsOf(live, 'p1', 'staff_id IS NOT NULL')).toEqual(before);
  // The same person in Test does map, so the nulls above are the gates.
  expect(await practicePrintAliasOf(kit.ctx, t.actor, input)).not.toBeNull();
});

it('falls back to the print pass when no spare is left to claim', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  await run(
    kit.env.DB,
    'UPDATE scan_practice_passes SET archived_at=1 WHERE live_session_id=? AND slot>0',
    [live],
  );
  const a = await trainee(testSessionId, 'Gus');
  expect((await scan(a.device.headers, code)).kind).toBe('ok');
  expect(await rowsOf(live, 'p1', `staff_id='${a.staffId}'`)).toEqual([]);
});

it('retires the print pass on a template change: a new print pass, the old code no longer maps', async () => {
  const { live, testSessionId } = await prepared();
  const oldCode = await printCode(live, 'p1');
  const t = await trainee(testSessionId, 'Hal');
  const input = (code: string) => ({ code, method: 'camera' }) as unknown as ScanInput;
  expect(await practicePrintAliasOf(kit.ctx, t.actor, input(oldCode))).not.toBeNull();
  const oldIds = (await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`)).map((r) => r.pass_id);

  const other = await releasedTemplate('Other kit template');
  await run(kit.env.DB, 'UPDATE scanning_sessions SET accepts=? WHERE id=?', [
    JSON.stringify({ templateIds: [other] }),
    live,
  ]);
  expect((await sync(await headers(), live)).status).toBe(200);

  const old = await rowsOf(live, 'p1', `pass_id='${oldIds[0]}'`);
  expect(old[0]?.archived_at).not.toBeNull();
  const live1 = await rowsOf(live, 'p1', `slot=${PRINT_SLOT} AND archived_at IS NULL`);
  expect(live1).toHaveLength(1);
  expect(live1[0]?.pass_id).not.toBe(oldIds[0]);
  const newCode = await printCode(live, 'p1');
  expect(newCode).not.toBe('');
  expect(newCode).not.toBe(oldCode);
  expect(await practicePrintAliasOf(kit.ctx, t.actor, input(oldCode))).toBeNull();
  expect(await practicePrintAliasOf(kit.ctx, t.actor, input(newCode))).not.toBeNull();
});

it('removes the print pass with the kit', async () => {
  const { live } = await prepared();
  expect(await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`)).toHaveLength(1);
  await run(kit.env.DB, 'DELETE FROM scan_practice_kits WHERE live_session_id=?', [live]);
  expect(await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`)).toEqual([]);
  expect(await rowsOf(live, 'p9', `slot=${PRINT_SLOT}`)).toEqual([]);
});

it('never maps for another org, a terminal, a key, a tag, a pass id or a non-print code', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  const t = await trainee(testSessionId, 'Ivy');
  const input = { code, method: 'camera' } as unknown as ScanInput;
  const before = await rowsOf(live, 'p1', 'staff_id IS NOT NULL');

  const otherOrg = await makeOrg(kit.fx, { name: 'Elsewhere' });
  expect(await practicePrintAliasOf(kit.ctx, { ...t.actor, orgId: otherOrg.id }, input)).toBeNull();
  expect(
    await practicePrintAliasOf(kit.ctx, { ...t.actor, terminal: true } as ScanActor, input),
  ).toBeNull();
  expect(
    await practicePrintAliasOf(kit.ctx, { ...t.actor, apiKeyId: 'key-1' } as ScanActor, input),
  ).toBeNull();
  const noStaff = { ...t.actor, staff: undefined } as unknown as ScanActor;
  expect(await practicePrintAliasOf(kit.ctx, noStaff, input)).toBeNull();
  const printId = (await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`))[0]?.pass_id ?? '';
  expect(
    await practicePrintAliasOf(kit.ctx, t.actor, {
      passId: printId,
      method: 'manual',
    } as ScanInput),
  ).toBeNull();
  const tag = { tag: { uid: '04aabbccddeeff' }, method: 'nfc' } as unknown as ScanInput;
  expect(await practicePrintAliasOf(kit.ctx, t.actor, tag)).toBeNull();
  expect(await rowsOf(live, 'p1', 'staff_id IS NOT NULL')).toEqual(before);

  // Codes that are not the print pass of this kit pass through: the others of the pack, a spare, a
  // person's own pass and a code that is no pass at all.
  const codeOf = async (where: string) => {
    const row = await first<{ pass_id: string; scan_code: string }>(
      kit.env.DB,
      `SELECT pp.pass_id,p.scan_code FROM scan_practice_passes pp JOIN passes p ON p.id=pp.pass_id
       WHERE pp.live_session_id=? AND ${where} LIMIT 1`,
      [live],
    );
    return row
      ? ((await scanCodeOf(kit.ctx, {
          id: row.pass_id,
          orgId: kit.org.id,
          scanCodeDigest: row.scan_code,
        })) ?? '')
      : '';
  };
  await syncDeviceKit(kit.ctx, t.actor);
  const others = [
    await codeOf("pp.persona_id='p2' AND pp.slot=0"),
    await codeOf(
      "pp.persona_id='p1' AND pp.slot>0 AND pp.staff_id IS NULL AND pp.archived_at IS NULL",
    ),
    await codeOf(`pp.persona_id='p1' AND pp.staff_id='${t.staffId}' AND pp.archived_at IS NULL`),
    'NOT-A-PASS-CODE',
  ];
  for (const other of others) {
    expect(other).not.toBe('');
    expect(
      await practicePrintAliasOf(kit.ctx, t.actor, { code: other, method: 'camera' } as ScanInput),
    ).toBeNull();
  }
});

it('a Live scanner reading the printed code claims and maps nothing', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  const staffId = await staffMember('Jo');
  await run(
    kit.env.DB,
    `UPDATE scanning_sessions SET settings=json_set(settings,'$.staffSignIn',json('true')) WHERE id=?`,
    [live],
  );
  const device = await kit.scanner({ mode: 'live', staffId, settings: { staffSignIn: true } });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [live, device.id],
  );
  const before = await rowsOf(live, 'p1', 'staff_id IS NOT NULL');
  const printId = (await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`))[0]?.pass_id;
  for (const path of ['/resolve', '/actions'] as const) {
    const res = await send(device.headers, code, path);
    if (res.status === 200) expect(((await res.json()) as { kind: string }).kind).not.toBe('ok');
  }
  expect(await rowsOf(live, 'p1', 'staff_id IS NOT NULL')).toEqual(before);
  const recorded = await all<{ pass_id: string }>(
    kit.env.DB,
    "SELECT pass_id FROM scans WHERE staff_id=? AND mode='test'",
    [staffId],
  );
  expect(recorded).toEqual([]);
  expect(printId).toBeTruthy();
  expect(testSessionId).toBeTruthy();
});

it('two parallel scans of the printed code by one person claim exactly one pass', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  const a = await trainee(testSessionId, 'Kim');
  const results = await Promise.all([send(a.device.headers, code), send(a.device.headers, code)]);
  for (const r of results) expect(r.status).toBe(200);
  expect(
    await rowsOf(live, 'p1', `staff_id='${a.staffId}' AND slot=0 AND archived_at IS NULL`),
  ).toHaveLength(1);
  const kinds = (await Promise.all(results.map((r) => r.json()))).map(
    (r) => (r as { kind: string }).kind,
  );
  expect(kinds.filter((k) => k === 'ok')).toHaveLength(1);
});

it('an idempotent retry after a chapter reset replays, not a key reuse conflict', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  const a = await trainee(testSessionId, 'Max');
  const same = { ...body({ code, method: 'camera' }), actionId: 'auto' };
  const first1 = await kit.post(a.device.headers, '/actions', same);
  expect(first1.status).toBe(200);
  const firstOutcome = (await first1.json()) as { kind: string };
  await resetDeviceKit(kit.ctx, a.actor, 'ins_outs');
  const retry = await kit.post(a.device.headers, '/actions', same);
  expect(retry.status).toBe(200);
  expect(((await retry.json()) as { kind: string }).kind).toBe(firstOutcome.kind);
});

it('a resolve then an act on the printed code claim the spare once', async () => {
  const { live, testSessionId } = await prepared();
  const code = await printCode(live, 'p1');
  const t = await trainee(testSessionId, 'Once');
  expect((await scan(t.device.headers, code, '/resolve')).kind).toBe('ready');
  const claimed = await rowsOf(live, 'p1', `staff_id='${t.staffId}'`);
  expect(claimed).toHaveLength(1);
  expect((await scan(t.device.headers, code)).kind).toBe('ok');
  expect(await rowsOf(live, 'p1', `staff_id='${t.staffId}'`)).toEqual(claimed);
});
