import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { needsOf } from './help-raise-facts.ts';
import { code, makeHelpSession, raise } from './help-raise-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);
beforeEach(async () => {
  await run(kit.env.DB, "DELETE FROM settings WHERE key = 'scan.approvalPin'");
  await run(
    kit.env.DB,
    "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.approvalPin', '\"never\"', ?)",
    [`org:${kit.org.id}`, kit.clock.now()],
  );
});

const base = {
  id: 'add',
  label: 'Add',
  kind: 'add',
  input: 'balance',
  amount: 1,
  minRole: 'desk',
} as const;

/** A door session with Desk approvals, a desk person on shift on a second device, and a held scan. */
async function held(repeat: 'cooldown' | 'once') {
  const action = { ...base, repeat, ...(repeat === 'cooldown' ? { cooldownMinutes: 10 } : {}) };
  const t = await kit.scanTemplate(`Held ${repeat}`, { actions: [action] });
  const s = await makeHelpSession({ staffRole: 'desk', templateIds: [t] });
  await run(
    kit.env.DB,
    "UPDATE scanning_sessions SET settings = json_set(settings, '$.approvals', 'desk') WHERE id = ?",
    [s.sessionId],
  );
  const b = await s.device('scan');
  const named = await s.bind(b, 'desk');
  const desk = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk' });
  const boss = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'manager' });
  const pass = await kit.scanPass(t, { balance: 0 });
  const go = (extra: Record<string, unknown>) =>
    act(s.first.headers, codeOf(pass), { actionId: 'add', ...extra });
  expect((await out(await go({}))).kind).toBe('ok');
  const heads = await out(await go({}));
  expect(heads.kind).toBe('heads_up');
  return { go, heads, named, desk, boss, pass, sessionHeaders: s.first.headers };
}

describe('approvals never commit a manager-only override', () => {
  it('refuses a Desk PIN and Approve as on a cooldown override, allows a Manager PIN', async () => {
    const w = await held('cooldown');
    expect(w.heads.reason).toBe('cooldown');
    const overrideOf = w.heads.scanId;
    const viaPin = await w.go({ overrideOf, approval: { staffId: w.desk.id, pin: w.desk.pin } });
    expect(await code(viaPin)).toBe('PIN_INVALID');
    const viaAs = await w.go({ overrideOf, approval: { approveAs: w.named.id } });
    expect(await code(viaAs)).toBe('APPROVE_AS_NOT_ALLOWED');
    const boss = await w.go({ overrideOf, approval: { staffId: w.boss.id, pin: w.boss.pin } });
    expect((await out(boss)).kind).toBe('ok');
  });

  it('a help request raised from an override act asks for a manager', async () => {
    const w = await held('cooldown');
    const res = await raise(w.sessionHeaders, {
      kind: 'approval',
      topic: 'act',
      act: {
        idempotencyKey: key(),
        input: codeOf(w.pass),
        clientTs: kit.clock.now(),
        actionId: 'add',
        overrideOf: w.heads.scanId,
      },
    });
    const body = (await res.json()) as { request?: { needs?: string }; code?: string };
    expect(res.status, JSON.stringify(body)).toBe(200);
    expect(body.request?.needs).toBe('manager');
  });

  it('still lets a Desk PIN and Approve as take a let-in-again override', async () => {
    const w = await held('once');
    const overrideOf = w.heads.scanId;
    const viaPin = await w.go({ overrideOf, approval: { staffId: w.desk.id, pin: w.desk.pin } });
    expect(viaPin.status, await viaPin.clone().text()).toBe(200);
    expect((await out(viaPin)).kind).toBe('ok');
    const again = await out(await w.go({}));
    const viaAs = await w.go({ overrideOf: again.scanId, approval: { approveAs: w.named.id } });
    expect((await out(viaAs)).kind).toBe('ok');
  });
});

describe('needsOf', () => {
  const actor = { settings: { approvals: 'desk' } } as never;
  it.each(['cooldown_override', 'access_override', 'tag_confirm', 'undo'])(
    '%s needs a manager even when Desk may approve',
    (kind) => expect(needsOf(kind, actor, { kind: 'add' })).toBe('manager'),
  );
  it.each(['act', 'let_in_again', 'capacity_override'])('%s may be a Desk', (kind) =>
    expect(needsOf(kind, actor, { kind: 'add' })).toBe('desk'),
  );
});
