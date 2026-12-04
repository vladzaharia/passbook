import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { kit } from '../scan/act-test-fixtures.ts';
import { beforeRun } from '../scan/help-race-test-fixtures.ts';
import { call, code, resolve } from '../scan/help-raise-test-fixtures.ts';
import { RACE_HELP_TRANSITION } from '../scan/race-tags.ts';
import { codeOf, key } from '../scan/test-kit.ts';
import { held as heldGuest, helpRow, setupAdmit, tpl } from './admit-test-fixtures.ts';

let t0 = 0;
beforeAll(async () => {
  await setupAdmit();
  t0 = kit.clock.now();
});
afterEach(() => kit.clock.set(t0));

const noName = async (res: Response) => {
  const text = await res.clone().text();
  expect(text).not.toContain('Anna');
  expect(text).not.toContain('greet');
};

describe('a late grant shows no name (K-D18)', () => {
  it('an idle reset between raise and grant: the request ends, a late approval is refused', async () => {
    const h = await heldGuest();
    expect((await call(h.k.headers, h.id, 'cancel')).status).toBe(200);
    const row = await helpRow(h.id);
    const late = await resolve(h.answerer.headers, h.id, 'approved', row?.version ?? 0);
    expect(late.status).toBe(409);
    expect(await code(late)).toBe('HELP_STALE');
    const polled = await h.poll();
    expect(polled.state).toBe('cancelled');
    expect(polled.handle).toBeUndefined();
    const res = await h.confirm('none');
    expect(await res.json()).toEqual({ screen: 'see_desk' });
  });

  it('an idle reset after the grant: the cancel withdraws it and the handle admits nobody', async () => {
    const h = await heldGuest();
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    const cancelled = await call(h.k.headers, h.id, 'cancel');
    expect(cancelled.status, await cancelled.clone().text()).toBe(200);
    expect(await helpRow(h.id)).toMatchObject({ state: 'cancelled' });
    const res = await h.confirm(handle);
    expect(res.status).toBe(409);
    await noName(res);
  });

  it('a new scan between raise and grant: a late approval is refused and shows no name', async () => {
    const h = await heldGuest();
    const next = await kit.scanPass(tpl, { firstName: 'Cy' });
    await kit.post(h.k.headers, '', {
      ...codeOf(next),
      scanId: key(),
    });
    const row = await helpRow(h.id);
    expect(row?.state).toBe('cancelled');
    const late = await resolve(h.answerer.headers, h.id, 'approved', row?.version ?? 0);
    expect(late.status).toBe(409);
    const polled = await h.poll();
    expect(polled.handle).toBeUndefined();
    await noName(await h.confirm('none'));
  });
});

describe('a stale approver shows nothing', () => {
  it('SCAN_STAFF_CHANGED: no grant, no handle, no name', async () => {
    const h = await heldGuest();
    const row = await helpRow(h.id);
    const out = await beforeRun(
      kit.env,
      RACE_HELP_TRANSITION,
      (db) =>
        run(db, 'UPDATE scanners SET staff_auth_epoch = staff_auth_epoch + 1 WHERE id = ?', [
          h.answerer.id,
        ]),
      () => resolve(h.answerer.headers, h.id, 'approved', row?.version ?? 0),
    );
    expect(out.fired).toBe(true);
    expect(await code(out.result)).toBe('SCAN_STAFF_CHANGED');
    const polled = await h.poll();
    expect(polled.state).toBe('open');
    expect(polled.handle).toBeUndefined();
    await noName(await h.confirm('none'));
  });

  it('HELP_STALE: a moved request gives the kiosk nothing', async () => {
    const h = await heldGuest();
    const row = await helpRow(h.id);
    const out = await beforeRun(
      kit.env,
      RACE_HELP_TRANSITION,
      async () => {
        await call(h.k.headers, h.id, 'cancel');
      },
      () => resolve(h.answerer.headers, h.id, 'approved', row?.version ?? 0),
    );
    expect(await code(out.result)).toBe('HELP_STALE');
    expect((await h.poll()).handle).toBeUndefined();
  });

  it('a grant given after the request expiry is still withdrawn, and its handle admits nobody', async () => {
    const h = await heldGuest();
    kit.clock.advance(100_000);
    await h.approve();
    const handle = (await h.poll()).handle ?? '';
    expect(handle).not.toBe('');
    kit.clock.advance(30_000);
    const cancelled = await call(h.k.headers, h.id, 'cancel');
    expect(cancelled.status, await cancelled.clone().text()).toBe(200);
    const res = await h.confirm(handle);
    expect(res.status).toBe(409);
    await noName(res);
  });
});
