import { expect } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import type { KioskDeviceSettings } from '../../../shared/contracts/scan-kiosk.ts';
import { all, first, run } from '../../platform/db.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { makeHelpSession, resolve } from '../scan/help-raise-test-fixtures.ts';
import { codeOf, key } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

export let tpl: string;
export async function setupAdmit(): Promise<void> {
  await setupActionFixture();
  tpl = await kit.scanTemplate('Admit card', {
    roles: { guestCode: 'memberNo' },
    actions: [
      { id: 'check_in', label: 'Check in', kind: 'check_in' },
      { id: 'other', label: 'Other', kind: 'check_in' },
    ],
  });
  await setLimit(kit.env.DB, kit.org.id, 'scanning.selfCheckIn', 1);
}

export type Hdrs = Record<string, string>;
export const scanAs = (h: Hdrs, pass: Parameters<typeof codeOf>[0], scanId = key()) =>
  kit.post(h, '', { ...codeOf(pass), scanId });
export const raiseAdmit = (h: Hdrs, scanId: string) =>
  kit.post(h, '/help', { topic: 'kiosk_admit', scanId, idempotencyKey: key() });
export const helpRow = (id: string) =>
  first<{ state: string; version: number; scan_id: string | null; used_scan_id: string | null }>(
    kit.env.DB,
    'SELECT state, version, scan_id, used_scan_id FROM scan_help_requests WHERE id = ?',
    [id],
  );
export const admitHandles = (id: string) =>
  all<{ used_at: number | null }>(
    kit.env.DB,
    "SELECT used_at FROM scan_kiosk_handles WHERE help_request_id = ? AND purpose = 'admit'",
    [id],
  );

/** A paired kiosk (outside any session) that joins the session once its guest is held. */
async function pairedKiosk(
  sessionOf: { first: { id: string } },
  over: Partial<KioskDeviceSettings> = {},
  approvals = 'managers',
) {
  const k = await pairKiosk(kit, tpl, {
    entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
    ...over,
  });
  const sessionId = async () =>
    (
      await first<{ session_id: string }>(
        kit.env.DB,
        'SELECT session_id FROM scanning_devices WHERE scanner_id = ?',
        [sessionOf.first.id],
      )
    )?.session_id ?? '';
  const join = async () => {
    const sid = await sessionId();
    await run(
      kit.env.DB,
      "UPDATE scanning_sessions SET settings = json_set(settings, '$.letInAgain', 'manager', '$.approvals', ?) WHERE id = ?",
      [approvals, sid],
    );
    await run(
      kit.env.DB,
      `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
       SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
      [sid, k.id],
    );
  };
  return { k, join };
}

/** A kiosk whose guest was held (a second scan of a pass already in), and a manager's device in its session. */
export async function held(over: Partial<KioskDeviceSettings> = {}, approvals = 'managers') {
  const pass = await kit.scanPass(tpl, { firstName: 'Anna' });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [tpl] });
  const { k, join } = await pairedKiosk(s, over, approvals);
  const answerer = await s.device('scan');
  await s.bind(answerer, 'manager');
  await scanAs(k.headers, pass);
  const scanId = key();
  await scanAs(k.headers, pass, scanId);
  await join();
  const res = await raiseAdmit(k.headers, scanId);
  expect(res.status, await res.clone().text()).toBe(200);
  const { id } = (await res.json()) as { id: string };
  const approve = async () => {
    const row = await helpRow(id);
    const done = await resolve(answerer.headers, id, 'approved', row?.version ?? 0);
    expect(done.status, await done.clone().text()).toBe(200);
  };
  const poll = async () =>
    (await (await kit.get(k.headers, `/help/${id}`)).json()) as { state: string; handle?: string };
  const confirm = async (handle: string, requestId = id) => {
    return kit.post(k.headers, '/kiosk/confirm', { handles: [handle], approval: { requestId } });
  };
  return { pass, s, k, answerer, scanId, id, approve, poll, confirm };
}
