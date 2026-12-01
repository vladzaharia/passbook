import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/factories.ts';
import { all, run } from '../../platform/db.ts';
import { act, kit, out } from './act-test-fixtures.ts';
import { code, makeHelpSession, setupActionFixture } from './help-raise-test-fixtures.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

const PIN = '739204';
const ADD = {
  id: 'add',
  label: 'Add',
  kind: 'add',
  input: 'balance',
  repeat: 'always',
  amount: 1,
} as const;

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

/** A manager (own PIN) on `s.first`, a staffed handheld, a kiosk, and one scan on the handheld. */
async function world() {
  const t = await kit.scanTemplate('Reach modes', { actions: [ADD] });
  const s = await makeHelpSession({ staffRole: 'manager', templateIds: [t] });
  const boss = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'manager', pin: PIN });
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ?, staff_confirmed_at = ? WHERE id = ?',
    [boss.id, now, now, now, s.first.id],
  );
  const a = await s.device('scan');
  await s.bind(a, 'desk');
  const kiosk = await s.device('kiosk');
  const pass = await kit.scanPass(t, { balance: 0 });
  const scanId = (await out(await act(a.headers, codeOf(pass), { actionId: 'add' }))).scanId;
  return { s, a, kiosk, bossId: boss.id, scanId: scanId as string };
}

type World = Awaited<ReturnType<typeof world>>;
const verbs: [string, (w: World, pin?: string) => Promise<Response>][] = [
  ['sign-out', (w, pin) => kit.post(w.s.first.headers, `/devices/${w.a.id}/sign-out`, { pin })],
  ['pause', (w, pin) => kit.post(w.s.first.headers, `/devices/${w.kiosk.id}/pause`, { pin })],
  ['resume', (w, pin) => kit.post(w.s.first.headers, `/devices/${w.kiosk.id}/resume`, { pin })],
  [
    'remote undo',
    (w, pin) =>
      kit.post(w.s.first.headers, `/scans/${w.scanId}/undo`, {
        idempotencyKey: key(),
        ...(pin ? { approval: { pin, staffId: w.bossId } } : {}),
      }),
  ],
];

describe.each(verbs)('approval PIN mode: %s', (_name, call) => {
  it('always: needs the PIN, a wrong one is refused, the right one lands', async () => {
    await setMode('always');
    const w = await world();
    const none = await call(w);
    expect(none.status).toBe(401);
    expect(await code(none)).toBe('APPROVAL_PIN_REQUIRED');
    expect(await code(await call(w, '000000'))).toBe('PIN_INVALID');
    const ok = await call(w, PIN);
    expect(ok.status, await ok.clone().text()).toBe(200);
  });

  it('never: lands with no PIN', async () => {
    await setMode('never');
    const w = await world();
    const res = await call(w);
    expect(res.status, await res.clone().text()).toBe(200);
  });

  it('shared (default): lands with the PIN', async () => {
    const w = await world();
    const res = await call(w, PIN);
    expect(res.status, await res.clone().text()).toBe(200);
  });
});

describe('never keeps the PIN for alone', () => {
  it('a lone requester still confirms with the PIN, not a bare flag', async () => {
    await setMode('never');
    const t = await kit.scanTemplate('Alone', {
      actions: [{ id: 'tier', label: 'Set', kind: 'set', input: 'tier', minRole: 'desk' }],
    });
    const s = await makeHelpSession({ staffRole: 'desk', templateIds: [t] });
    const pass = await kit.scanPass(t, { tier: 'Silver' });
    const res = await act(s.first.headers, codeOf(pass), {
      actionId: 'tier',
      value: 'Gold',
      approval: { alone: true },
    });
    const o = await out(res);
    expect(res.status === 200 ? o.kind : 'refused').not.toBe('ok');
    const rows = await all<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM scans WHERE approved_for IS NOT NULL AND pass_id = ?',
      [pass.id],
    );
    expect(rows[0]?.n).toBe(0);
  });
});
