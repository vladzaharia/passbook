import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { kit } from '../scan/act-test-fixtures.ts';
import { code, makeHelpSession } from '../scan/help-raise-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import {
  admitHandles,
  held,
  helpRow,
  raiseAdmit,
  scanAs,
  setupAdmit,
  tpl,
} from './admit-test-fixtures.ts';

beforeAll(setupAdmit);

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
    const scan = await scanAs(h.k.headers, await kit.scanPass(tpl, { firstName: 'Cy' }));
    expect(scan.status).toBe(200);
    expect(await scan.json()).toMatchObject({ screen: 'welcome', greet: 'Cy' });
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
