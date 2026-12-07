import { expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/factories.ts';
import { first, run } from '../../platform/db.ts';
import { scanCodeDigest } from '../passes/scan-code-at-rest.ts';
import type { ScanActor } from './actor.ts';

import { archivePracticePasses, resetDeviceKit, syncDeviceKit } from './practice-device.ts';
import { practicePrintCodes } from './practice-kit.ts';
import { headers, liveSession, staffMember, sync } from './practice-test-fixtures.ts';
import { byScanCodeStmt } from './repo-lookup-code.ts';
import {
  kit,
  request,
  setupPairingAuthorityFixture,
} from './repo-pairing-authority-split-test-fixtures.ts';
import { recordProgress } from './training-service.ts';

setupPairingAuthorityFixture();

/** The fields the practice routes read from a paired scanner with a signed-in person. */
function scanner(testSessionId: string, staffId: string | null, over: Partial<ScanActor> = {}) {
  return {
    principal: 'scanner',
    orgId: kit.org.id,
    mode: 'test',
    actor: { type: 'scanner', id: 'scanner-practice' },
    staff: staffId ? { id: staffId, role: 'door' } : null,
    terminal: false,
    scanningSession: { id: testSessionId, status: 'active', updatedAt: 0 },
    ...over,
  } as unknown as ScanActor;
}

async function prepared() {
  const sessionId = await liveSession();
  const { body } = await sync(await headers(), sessionId);
  return { sessionId, testSessionId: body.testSessionId };
}

it('claims the signed-in person’s own passes from the spares', async () => {
  const { testSessionId } = await prepared();
  const staffId = await staffMember('Rae');
  const kitView = await syncDeviceKit(kit.ctx, scanner(testSessionId, staffId));
  const own = kitView.passes.filter((p) => p.staffId === staffId);
  expect(own.map((p) => p.personaId).sort()).toEqual(['p1', 'p9']);
  expect(own.every((p) => p.generation === 1 && p.codeDigest)).toBe(true);
  expect(kitView.refill).toBe(false);
  const again = await syncDeviceKit(kit.ctx, scanner(testSessionId, staffId));
  expect(
    again.passes
      .filter((p) => p.staffId === staffId)
      .map((p) => p.passId)
      .sort(),
  ).toEqual(own.map((p) => p.passId).sort());
});

it('two claims at once leave the person one pass per persona', async () => {
  const { testSessionId } = await prepared();
  const staffId = await staffMember('Ola');
  await Promise.all([
    syncDeviceKit(kit.ctx, scanner(testSessionId, staffId)),
    syncDeviceKit(kit.ctx, scanner(testSessionId, staffId)),
  ]);
  const view = await syncDeviceKit(kit.ctx, scanner(testSessionId, staffId));
  expect(view.passes.filter((p) => p.staffId === staffId)).toHaveLength(2);
});

it('a chapter reset retires the passes and claims the next generation', async () => {
  const { testSessionId } = await prepared();
  const staffId = await staffMember('Ike');
  const first = await syncDeviceKit(kit.ctx, scanner(testSessionId, staffId));
  const next = await resetDeviceKit(kit.ctx, scanner(testSessionId, staffId), 'ins_outs');
  const own = next.passes.filter((p) => p.staffId === staffId);
  expect(own.every((p) => p.generation === 2)).toBe(true);
  expect(own.some((p) => first.passes.some((f) => f.passId === p.passId))).toBe(false);
});

it('keeps the passes and asks for a refill when a reset finds no spare', async () => {
  const { testSessionId } = await prepared();
  const staffId = await staffMember('Kai');
  const me = scanner(testSessionId, staffId);
  let before = await syncDeviceKit(kit.ctx, me);
  let after = before;
  for (let i = 0; i < 50 && !after.refill; i++) {
    before = after;
    after = await resetDeviceKit(kit.ctx, me, 'ins_outs');
  }
  expect(after.refill).toBe(true);
  const own = (v: typeof after) =>
    v.passes
      .filter((p) => p.staffId === staffId)
      .map((p) => `${p.passId}:${p.generation}`)
      .sort();
  expect(own(after)).toHaveLength(2);
  expect(own(after)).toEqual(own(before));
  const again = await resetDeviceKit(kit.ctx, me, 'ins_outs');
  expect(own(again)).toEqual(own(before));
});

it('five staff each start a round and reset three times on one console sync', async () => {
  const staff = [];
  for (let i = 0; i < 5; i++) staff.push(await staffMember(`S${i}`));
  const { testSessionId } = await prepared();
  for (const staffId of staff) {
    const me = scanner(testSessionId, staffId);
    expect((await syncDeviceKit(kit.ctx, me)).refill).toBe(false);
    for (let round = 2; round <= 4; round++) {
      const view = await resetDeviceKit(kit.ctx, me, 'ins_outs');
      expect(view.refill).toBe(false);
      const own = view.passes.filter((p) => p.staffId === staffId);
      expect(own.map((p) => p.generation)).toEqual([round, round]);
    }
  }
});

it('a retired pass no longer looks up, its successor does', async () => {
  const { testSessionId } = await prepared();
  const staffId = await staffMember('Lee');
  const me = scanner(testSessionId, staffId);
  const code = async (v: Awaited<ReturnType<typeof syncDeviceKit>>) =>
    (await practicePrintCodes(kit.ctx, kit.org.id, v.liveSessionId, staffId)).find(
      (p) => p.staffId === staffId && p.personaId === 'p1',
    )?.scanCode ?? '';
  const old = await code(await syncDeviceKit(kit.ctx, me));
  const fresh = await code(await resetDeviceKit(kit.ctx, me, 'ins_outs'));
  const find = async (c: string) =>
    byScanCodeStmt(kit.env.DB, kit.org.id, await scanCodeDigest(c), 'test').first();
  expect(await find(old)).toBeNull();
  expect(await find(fresh)).not.toBeNull();
});

it('archivePracticePasses retires one person in every kit of the org', async () => {
  const a = await prepared();
  const b = await prepared();
  const staffId = await staffMember('Uma');
  await syncDeviceKit(kit.ctx, scanner(a.testSessionId, staffId));
  await syncDeviceKit(kit.ctx, scanner(b.testSessionId, staffId));
  await archivePracticePasses(kit.ctx, {
    orgId: kit.org.id,
    staffId,
    liveSessionId: null,
    chapter: 'ins_outs',
    actor: { type: 'user', id: 'u-1' },
  });
  for (const t of [a, b]) {
    const view = await syncDeviceKit(kit.ctx, scanner(t.testSessionId, staffId));
    expect(view.passes.filter((p) => p.staffId === staffId).every((p) => p.generation === 2)).toBe(
      true,
    );
  }
});

it('refuses a terminal, a key, no sign-in, Live and a session with no kit', async () => {
  const { testSessionId } = await prepared();
  const staffId = await staffMember('Noa');
  const refusal = (actor: ScanActor) =>
    syncDeviceKit(kit.ctx, actor).then(
      () => null,
      (e: { code?: string }) => e.code,
    );
  expect(await refusal(scanner(testSessionId, null))).toBe('STAFF_NOT_BOUND');
  expect(await refusal(scanner(testSessionId, staffId, { terminal: true }))).toBe(
    'STAFF_NOT_BOUND',
  );
  expect(await refusal(scanner(testSessionId, staffId, { apiKeyId: 'k' }))).toBe('STAFF_NOT_BOUND');
  expect(await refusal(scanner(testSessionId, staffId, { mode: 'live' }))).toBe(
    'PRACTICE_TEST_MODE',
  );
  expect(await refusal(scanner('no-such-session', staffId))).toBe('PRACTICE_KIT_NOT_FOUND');
  expect(await refusal(scanner(testSessionId, staffId, { orgId: 'org-other' }))).toBe(
    'PRACTICE_KIT_NOT_FOUND',
  );
});

it('answers a paired Test scanner with a signed-in person and refuses the rest', async () => {
  const { sessionId, testSessionId } = await prepared();
  const other = await makeOrg(kit.fx);
  const foreign = await liveSession(undefined, other.id);
  const paired = async (session: string, mode: 'live' | 'test', orgId = kit.org.id) => {
    await run(
      kit.env.DB,
      `UPDATE scanning_sessions SET mode=?,settings=(SELECT json_set(settings,'$.staffSignIn',json('true'))
         FROM scanning_sessions WHERE id=?) WHERE id=?`,
      [mode, testSessionId, session],
    );
    const staffId = await staffMember('Ivy', orgId);
    const s = await kit.scanner({ mode, orgId, staffId, settings: { staffSignIn: true } });
    await run(
      kit.env.DB,
      `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
       SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
      [session, s.id],
    );
    return s.headers;
  };
  const post = async (h: Record<string, string>) => {
    const res = await request('POST', '/scan/practice-kit/sync', h, {});
    return `${res.status} ${res.status === 200 ? '' : ((await res.json()) as { code?: string }).code}`;
  };
  expect([
    await post(await paired(testSessionId, 'test')),
    await post(await headers()),
    await post(await paired(sessionId, 'live')),
    await post(await paired(foreign, 'test', other.id)),
  ]).toEqual([
    '200 ',
    '422 SCAN_SCOPE_REQUIRED',
    '422 PRACTICE_TEST_MODE',
    '404 PRACTICE_KIT_NOT_FOUND',
  ]);
});

it("a chapter_reset progress update retires the person's current passes in the kit", async () => {
  const { testSessionId } = await prepared();
  const staffId = await staffMember('Lou');
  const other = await staffMember('Mia');
  const me = scanner(testSessionId, staffId);
  await syncDeviceKit(kit.ctx, me);
  await syncDeviceKit(kit.ctx, scanner(testSessionId, other));
  const live = (id: string) =>
    first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scan_practice_passes WHERE staff_id = ? AND archived_at IS NULL',
      [id],
    ).then((r) => r?.n ?? 0);
  expect(await live(staffId)).toBeGreaterThan(0);
  const others = await live(other);
  await recordProgress(kit.ctx, me, {
    kind: 'chapter_reset',
    round: 'scanner',
    chapter: 'ins_outs',
  });
  expect(await live(staffId)).toBe(0);
  expect(await live(other)).toBe(others);
});
