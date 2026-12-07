import { expect, it } from 'vitest';
import type { ScanInput } from '../../../shared/contracts/scan-act.ts';
import { all, first, run } from '../../platform/db.ts';
import type { ScanActor } from './actor.ts';
import { resetDeviceKit, syncDeviceKit } from './practice-device.ts';
import { practicePrintCodes } from './practice-kit.ts';
import { body } from './practice-livecode-test-fixtures.ts';
import { practicePrintAliasOf } from './practice-print-alias.ts';
import { headers, liveSession, staffMember, sync } from './practice-test-fixtures.ts';
import { byScanCodeStmt } from './repo-lookup.ts';
import { kit, setupPairingAuthorityFixture } from './repo-pairing-authority-split-test-fixtures.ts';
import { PRINT_SLOT } from './repo-practice-print.ts';

setupPairingAuthorityFixture();

const PER_STAFF_PERSONAS = ['p1', 'p9'];

async function prepared() {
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
async function trainee(testSessionId: string, name: string, mode: 'live' | 'test' = 'test') {
  const staffId = await staffMember(name);
  const device = await kit.scanner({ mode, staffId, settings: { staffSignIn: true } });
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

const scan = async (headers: Record<string, string>, code: string, path = '/actions') => {
  const res = await kit.post(headers, path, {
    ...body({ code, method: 'camera' }),
    ...(path === '/actions' ? { actionId: 'auto' } : {}),
  });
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
  expect(await byScanCodeStmt(kit.env.DB, kit.org.id, code, 'test').first()).not.toBeNull();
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
  expect(aSecond).toEqual(expect.objectContaining({ reason: aSecond.reason }));
  expect(aSecond.reason).toBe(bSecond.reason);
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
  // resolve answers the same way, and a typed read maps too.
  const resolved = await scan(a.device.headers, code, '/resolve');
  expect(resolved.kind).not.toBe('ok');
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

it('retires the print pass with its template and removes it with the kit', async () => {
  const { live } = await prepared();
  const ids = (await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`)).map((r) => r.pass_id);
  expect(ids).toHaveLength(1);
  await run(kit.env.DB, 'DELETE FROM scan_practice_kits WHERE live_session_id=?', [live]);
  expect(await rowsOf(live, 'p1', `slot=${PRINT_SLOT}`)).toEqual([]);
  expect(await rowsOf(live, 'p9', `slot=${PRINT_SLOT}`)).toEqual([]);
});
