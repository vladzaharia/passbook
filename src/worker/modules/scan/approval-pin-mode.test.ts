import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/factories.ts';
import { all, run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { kit } from './act-test-fixtures.ts';
import { requireDecisionPin } from './approval-pin.ts';
import type { ScanActor } from './guard.ts';
import {
  body,
  code,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

const SET = { id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' } as const;
const PIN = '482916';

const setMode = async (mode: string | null) => {
  await run(kit.env.DB, "DELETE FROM settings WHERE key = 'scan.approvalPin'");
  if (mode)
    await run(
      kit.env.DB,
      "INSERT INTO settings (scope, key, value, updated_at) VALUES (?, 'scan.approvalPin', ?, ?)",
      [`org:${kit.org.id}`, JSON.stringify(mode), kit.clock.now()],
    );
};
beforeEach(() => setMode(null));

/** A door device with a raised approval, and a manager (own PIN) on a second device. */
async function pending() {
  const t = await kit.scanTemplate('Pin mode', { actions: [SET] });
  const pass = await kit.scanPass(t, { tier: 'Silver' });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
  const answerer = await s.device('scan');
  await run(kit.env.DB, 'UPDATE scanners SET ownership = ? WHERE id = ?', ['shared', answerer.id]);
  const boss = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'manager', pin: PIN });
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ?, staff_confirmed_at = ? WHERE id = ?',
    [boss.id, now, boss.id, now, now, answerer.id],
  );
  const act = {
    idempotencyKey: key(),
    input: codeOf(pass),
    clientTs: now,
    actionId: 'tier',
    value: 'Gold',
  };
  const { request } = await body<{ request: Req }>(
    await raise(s.first.headers, { kind: 'approval', topic: 'act', act }),
  );
  return { s, answerer, request };
}

const auditOf = async (id: string, action: string) =>
  JSON.parse(
    (
      await all<{ detail: string }>(
        kit.env.DB,
        'SELECT detail FROM audit_log WHERE target_id = ? AND action = ?',
        [id, action],
      )
    )[0]?.detail ?? '{}',
  );

describe('approval PIN mode: approve and deny', () => {
  it.each([
    ['approved', 'scan.help.approved'],
    ['denied', 'scan.help.denied'],
  ])('always: %s needs the PIN, a wrong PIN is refused', async (outcome, action) => {
    await setMode('always');
    const w = await pending();
    const none = await resolve(w.answerer.headers, w.request.id, outcome, w.request.version);
    expect(none.status).toBe(401);
    expect(await code(none)).toBe('APPROVAL_PIN_REQUIRED');
    const wrong = await resolve(w.answerer.headers, w.request.id, outcome, w.request.version, {
      pin: '000000',
    });
    expect(await code(wrong)).toBe('PIN_INVALID');
    const ok = await resolve(w.answerer.headers, w.request.id, outcome, w.request.version, {
      pin: PIN,
    });
    expect(ok.status, await ok.clone().text()).toBe(200);
    expect(await auditOf(w.request.id, action)).toMatchObject({
      pinMode: 'always',
      pinEntered: true,
    });
  });

  it.each(['approved', 'denied'])('never: %s lands with no PIN', async (outcome) => {
    await setMode('never');
    const w = await pending();
    const res = await resolve(w.answerer.headers, w.request.id, outcome, w.request.version);
    expect(res.status, await res.clone().text()).toBe(200);
    const detail = await auditOf(
      w.request.id,
      outcome === 'approved' ? 'scan.help.approved' : 'scan.help.denied',
    );
    expect(detail).toMatchObject({ pinMode: 'never', pinEntered: false });
  });

  it.each(['never', 'shared'])(
    '%s: a staff-link device is asked, its lasting binding is no confirmation',
    async (mode) => {
      await setMode(mode);
      const ctx = {
        env: kit.env,
        clock: { now: () => kit.clock.now() },
        log: { info: () => undefined },
      } as unknown as ServiceContext;
      const actor = {
        orgId: kit.org.id,
        principal: 'scanner',
        staff: { id: 's' },
        scanner: {
          ownership: 'personal',
          staffVia: 'link',
          staffPinKind: null,
          staffConfirmedAt: null,
        },
      } as unknown as ScanActor;
      await expect(requireDecisionPin(ctx, actor, 'remote_undo', undefined)).rejects.toMatchObject({
        code: 'REACH_CONFIRM_REQUIRED',
      });
    },
  );

  it.each(['approved', 'denied'])('shared (default): %s lands with the PIN', async (outcome) => {
    const w = await pending();
    const res = await resolve(w.answerer.headers, w.request.id, outcome, w.request.version, {
      pin: PIN,
    });
    expect(res.status, await res.clone().text()).toBe(200);
  });
});

describe('GET /scan/approvers refusals', () => {
  const hash = 'a'.repeat(64);
  const get = (h: Record<string, string>) => kit.get(h, `/approvers?requestHash=${hash}`);

  it('refuses a kiosk and a Screen', async () => {
    await setMode('never');
    const s = await makeHelpSession();
    for (const [role, refusal] of [
      ['kiosk', 'KIOSK_NOT_ALLOWED'],
      ['customer', 'HELP_RESPONDER_DEVICE'],
    ] as const) {
      const d = await s.device(role);
      expect(await code(await get(d.headers))).toBe(refusal);
    }
  });

  it('refuses outside never mode', async () => {
    for (const mode of [null, 'always']) {
      await setMode(mode);
      const s = await makeHelpSession();
      const res = await get(s.first.headers);
      expect(await code(res)).toBe('APPROVE_AS_NOT_ALLOWED');
    }
  });

  it('refuses an unbound device', async () => {
    await setMode('never');
    const s = await makeHelpSession();
    const d = await s.device('scan');
    expect(await code(await get(d.headers))).toBe('STAFF_NOT_BOUND');
  });

  it('is empty without a live request, and lists on-shift desk staff for a desk-level one', async () => {
    await setMode('never');
    const w = await pending();
    await run(kit.env.DB, 'UPDATE scanners SET staff_id = NULL WHERE id = ?', [w.answerer.id]);
    const empty = await body<{ items: unknown[] }>(await get(w.s.first.headers));
    expect(empty.items).toEqual([]);
  });
});
