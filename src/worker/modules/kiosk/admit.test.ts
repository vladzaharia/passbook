import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, setLimit } from '../../../../test/helpers/index.ts';
import { all, first, run } from '../../platform/db.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { code, makeHelpSession, resolve } from '../scan/help-raise-test-fixtures.ts';
import { codeOf, key } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let tpl: string;
beforeAll(async () => {
  await setupActionFixture();
  tpl = await kit.scanTemplate('Admit card', {
    actions: [
      { id: 'check_in', label: 'Check in', kind: 'check_in' },
      { id: 'other', label: 'Other', kind: 'check_in' },
    ],
  });
  await setLimit(kit.env.DB, kit.org.id, 'scanning.selfCheckIn', 1);
});

type Hdrs = Record<string, string>;
const scanAs = (h: Hdrs, pass: Parameters<typeof codeOf>[0], scanId = key()) =>
  kit.post(h, '', { ...codeOf(pass), scanId });
const raiseAdmit = (h: Hdrs, scanId: string) =>
  kit.post(h, '/help', { topic: 'kiosk_admit', scanId, idempotencyKey: key() });
const helpRow = (id: string) =>
  first<{ state: string; version: number; scan_id: string | null; used_scan_id: string | null }>(
    kit.env.DB,
    'SELECT state, version, scan_id, used_scan_id FROM scan_help_requests WHERE id = ?',
    [id],
  );
const admitHandles = (id: string) =>
  all<{ used_at: number | null }>(
    kit.env.DB,
    "SELECT used_at FROM scan_kiosk_handles WHERE help_request_id = ? AND purpose = 'admit'",
    [id],
  );

/** A paired kiosk (outside any session) that joins the session once its guest is held. */
async function pairedKiosk(sessionOf: { first: { id: string } }) {
  const k = await pairKiosk(kit, tpl);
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
      "UPDATE scanning_sessions SET settings = json_set(settings, '$.letInAgain', 'manager') WHERE id = ?",
      [sid],
    );
    await run(
      kit.env.DB,
      `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
       SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
      [sid, k.id],
    );
  };
  // A kiosk acts with no one signed in: the session stops asking for sign-in once the approver has answered.
  const open = async () =>
    run(
      kit.env.DB,
      "UPDATE scanning_sessions SET settings = json_set(settings, '$.staffSignIn', json('false')) WHERE id = ?",
      [await sessionId()],
    );
  return { k, join, open };
}

/** A kiosk whose guest was held (a second scan of a pass already in), and a manager's device in its session. */
async function held() {
  const pass = await kit.scanPass(tpl, { firstName: 'Anna' });
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [tpl] });
  const { k, join, open } = await pairedKiosk(s);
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
    await open();
    return kit.post(k.headers, '/kiosk/confirm', { handles: [handle], approval: { requestId } });
  };
  return { pass, s, k, answerer, scanId, id, approve, poll, confirm };
}

describe('kiosk_admit raise (K-D18)', () => {
  it('is a staff approval of the kiosk own held scan', async () => {
    const h = await held();
    const row = await first<{ kind: string; topic: string; pass_id: string; scan_id: string }>(
      kit.env.DB,
      'SELECT kind, topic, pass_id, scan_id FROM scan_help_requests WHERE id = ?',
      [h.id],
    );
    expect(row).toMatchObject({ kind: 'approval', topic: 'kiosk_admit', pass_id: h.pass.id });
    expect(row?.scan_id).not.toBe(h.scanId);
  });

  it('refuses another kiosk, with the first kiosk scanId', async () => {
    const h = await held();
    const other = await h.s.device('kiosk');
    const res = await raiseAdmit(other.headers, h.scanId);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('HELP_NOT_NEEDED');
  });

  it('refuses a kiosk of another org', async () => {
    const h = await held();
    const org = await makeOrg(kit.fx);
    await setLimit(kit.env.DB, org.id, 'scanning.selfCheckIn', 1);
    const s = await makeHelpSession({ orgId: org.id });
    const other = await s.device('kiosk');
    const res = await raiseAdmit(other.headers, h.scanId);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(await helpRow(h.id)).toMatchObject({ state: 'open' });
  });

  it('refuses a scan that was let in', async () => {
    const pass = await kit.scanPass(tpl, { firstName: 'Bo' });
    const s = await makeHelpSession({ templateIds: [tpl] });
    const k = await s.device('kiosk');
    const scanId = key();
    await scanAs(k.headers, pass, scanId);
    expect(await code(await raiseAdmit(k.headers, scanId))).toBe('HELP_NOT_NEEDED');
  });
});

describe('the admit handle', () => {
  it('is issued once: a second poll gets none, and one row exists', async () => {
    const h = await held();
    expect((await h.poll()).handle).toBeUndefined();
    await h.approve();
    const first = await h.poll();
    expect(first.state).toBe('approved');
    expect(first.handle).toEqual(expect.any(String));
    expect((await h.poll()).handle).toBeUndefined();
    expect(await admitHandles(h.id)).toHaveLength(1);
  });

  it('redeems the grant once and greets from the request pass', async () => {
    const h = await held();
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    const res = await h.confirm(handle);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ screen: 'welcome', greet: 'Anna' });
    expect(await helpRow(h.id)).toMatchObject({ state: 'used' });
    const again = await h.confirm(handle);
    expect(await again.json()).toEqual({ screen: 'see_desk' });
    expect(await helpRow(h.id)).toMatchObject({ state: 'used' });
  });

  it('is refused against another request id', async () => {
    const h = await held();
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    const res = await h.confirm(handle, key());
    expect(await res.json()).toEqual({ screen: 'see_desk' });
    expect(await helpRow(h.id)).toMatchObject({ state: 'approved' });
  });
});

describe('another act of the kiosk', () => {
  it('cancels the open request', async () => {
    const h = await held();
    await scanAs(h.k.headers, await kit.scanPass(tpl, { firstName: 'Cy' }));
    expect(await helpRow(h.id)).toMatchObject({ state: 'cancelled' });
  });

  it('cancels an approved grant before it is redeemed', async () => {
    const h = await held();
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    await scanAs(h.k.headers, await kit.scanPass(tpl, { firstName: 'Cy' }));
    expect(await helpRow(h.id)).toMatchObject({ state: 'cancelled' });
    const res = await h.confirm(handle);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'APPROVAL_GRANT_INVALID' });
  });

  it('is not triggered by the redeem itself', async () => {
    const h = await held();
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    await h.confirm(handle);
    expect(await helpRow(h.id)).toMatchObject({ state: 'used' });
  });
});
