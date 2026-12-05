import { expect, it } from 'vitest';
import type { ScanActor } from './actor.ts';
import { archivePracticePasses, resetDeviceKit, syncDeviceKit } from './practice-device.ts';
import { headers, liveSession, staffMember, sync } from './practice-test-fixtures.ts';
import { kit, setupPairingAuthorityFixture } from './repo-pairing-authority-split-test-fixtures.ts';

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
  expect(own.every((p) => p.generation === 1 && p.scanCode)).toBe(true);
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

it('asks for a refill when the spares run out', async () => {
  const { testSessionId } = await prepared();
  let last = null as Awaited<ReturnType<typeof syncDeviceKit>> | null;
  for (let i = 0; i < 4; i++)
    last = await syncDeviceKit(kit.ctx, scanner(testSessionId, await staffMember(`P${i}`)));
  expect(last?.refill).toBe(true);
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
