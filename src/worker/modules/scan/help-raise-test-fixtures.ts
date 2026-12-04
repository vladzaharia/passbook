import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { kioskSettings } from '../kiosk/lookup-test-fixtures.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { key } from './test-kit.ts';

export { kit, setupActionFixture };
export type Hdrs = Record<string, string>;
export type Device = Awaited<ReturnType<typeof kit.scanner>>;

/** A session with a staff handheld that can answer, a second one, a kiosk and a Screen, all bound to it. */
export async function makeHelpSession(
  o: {
    staffRole?: 'door' | 'desk' | 'manager';
    orgId?: string;
    mode?: 'live' | 'test';
    templateIds?: string[];
  } = {},
) {
  const sessionId = kit.fx.ids.id();
  const orgId = o.orgId ?? kit.org.id;
  const templateIds = o.templateIds ?? [];
  const base = { orgId, templateIds, ...(o.mode ? { mode: o.mode } : {}) };
  const first = await kit.scanner(base);
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
     SELECT ?,org_id,mode,name,'active',?,settings,time_zone,created_at,updated_at FROM scanners WHERE id=?`,
    [sessionId, JSON.stringify({ templateIds }), first.id],
  );
  await run(
    kit.env.DB,
    "UPDATE scanning_sessions SET settings = json_set(settings, '$.staffSignIn', json('true')) WHERE id = ?",
    [sessionId],
  );
  const join = (d: Device, surface: string) =>
    run(
      kit.env.DB,
      `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
       SELECT id,?,org_id,mode,?,?,'{}' FROM scanners WHERE id=?`,
      [sessionId, surface, surface, d.id],
    );
  await join(first, 'phone');
  const device = async (deviceRole: 'scan' | 'kiosk' | 'monitor' | 'customer') => {
    const d = await kit.scanner({
      ...base,
      deviceRole,
      ...(deviceRole === 'kiosk' ? { settings: { kiosk: kioskSettings() } } : {}),
    });
    await join(d, deviceRole === 'scan' ? 'phone' : 'desk');
    return d;
  };
  const bind = async (d: Device, role: 'door' | 'desk' | 'manager') => {
    const s = await makeScanStaff(kit.fx, { orgId, role });
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ?, staff_confirmed_at = ? WHERE id = ?',
      [s.id, now, s.id, now, now, d.id],
    );
    return s;
  };
  const staff = await bind(first, o.staffRole ?? 'desk');
  return { sessionId, first, staff, device, bind };
}

export const raiseBody = (over: Record<string, unknown> = {}) => ({
  kind: 'help',
  topic: 'scanner_help',
  idempotencyKey: key(),
  ...over,
});

export const raise = (h: Hdrs, over: Record<string, unknown> = {}) =>
  kit.post(h, '/help', raiseBody(over));
export const call = (h: Hdrs, id: string, verb: string, body: Record<string, unknown> = {}) =>
  kit.post(h, `/help/${id}/${verb}`, body);
export const claim = (h: Hdrs, id: string, version: number) => call(h, id, 'claim', { version });
export const resolve = (h: Hdrs, id: string, outcome: string, version: number, extra = {}) =>
  call(h, id, 'resolve', { outcome, version, idempotencyKey: key(), ...extra });

export type Req = { id: string; state: string; version: number; [k: string]: unknown };
export const raised = async (h: Hdrs, over: Record<string, unknown> = {}) => {
  const res = await raise(h, over);
  if (res.status !== 200) throw new Error(`raise ${res.status} ${await res.text()}`);
  const out = (await res.json()) as { request?: Req } & Req;
  // A kiosk device is answered with its own flat view, not the staff envelope.
  return out.request ?? out;
};
export const body = async <T>(res: Response) => (await res.json()) as T;
export const code = async (res: Response) => (await body<{ code?: string }>(res)).code;
