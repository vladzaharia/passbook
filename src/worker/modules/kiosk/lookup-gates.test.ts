import { beforeEach, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { LOCK_MS } from './device-lock.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let templateId: string;
let kiosk: Record<string, string>;

const post = (path: string, body: unknown, headers = kiosk) => kit.post(headers, path, body);
const lookup = (body: unknown, headers = kiosk) => post('/kiosk/lookup', body, headers);
const confirm = (handles: string[], headers = kiosk) =>
  post('/kiosk/confirm', { handles }, headers);
const byEmail = (value: string, extra: object = {}) => ({ kind: 'email', value, ...extra });
type View = { screen: string; rows?: { handle: string }[] };
const view = async (res: Response) => (await res.json()) as View;

beforeEach(async () => {
  kit = await setupScanKit();
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
  kiosk = (await pairKiosk(kit, templateId)).headers;
  await kit.scanPass(templateId, { firstName: 'Anna' }, { holderEmail: 'anna@example.com' });
});

async function handleFor(body: unknown, headers = kiosk) {
  return (await view(await lookup(body, headers))).rows?.[0]?.handle ?? '';
}

describe('settings and plan', () => {
  it('answers see_desk when Find me is off, as for a miss', async () => {
    const off = await pairKiosk(kit, templateId, {
      entries: { pass: true, findMe: false, code: false, walkIn: false, leaving: true },
    });
    expect(await view(await lookup(byEmail('anna@example.com'), off.headers))).toEqual({
      screen: 'see_desk',
    });
  });

  it('answers see_desk for a kind the kiosk does not offer', async () => {
    const only = await pairKiosk(kit, templateId, { findMeKinds: ['member'] });
    expect(await view(await lookup(byEmail('anna@example.com'), only.headers))).toEqual({
      screen: 'see_desk',
    });
  });

  it('answers see_desk for Leaving when it is off or the direction is in', async () => {
    const inOnly = await pairKiosk(kit, templateId, { direction: 'in' });
    const res = await lookup(byEmail('anna@example.com', { direction: 'out' }), inOnly.headers);
    expect(await view(res)).toEqual({ screen: 'see_desk' });
  });

  it('refuses a Live org without self check-in and waives Test', async () => {
    await setLimit(kit.env.DB, kit.org.id, 'scanning.selfCheckIn', 0);
    expect((await lookup(byEmail('anna@example.com'))).status).toBe(403);
    expect((await confirm(['x'])).status).toBe(403);
    const test = await pairKiosk(kit, templateId, {}, { mode: 'test' });
    await setLimit(kit.env.DB, kit.org.id, 'scanning.selfCheckIn', 0);
    expect((await lookup(byEmail('anna@example.com'), test.headers)).status).toBe(200);
  });
});

describe('leaving needs the in/out plan', () => {
  const both = () =>
    pairKiosk(
      kit,
      templateId,
      { direction: 'both' },
      { settings: { checkIn: { mode: 'in_out' } } },
    );

  it('refuses a leaving lookup when the plan has no in/out, and never a find lookup', async () => {
    kiosk = (await both()).headers;
    await setLimit(kit.env.DB, kit.org.id, 'scanning.rules', 0);
    expect((await lookup(byEmail('anna@example.com', { direction: 'out' }))).status).toBe(403);
    expect((await lookup(byEmail('anna@example.com'))).status).toBe(200);
  });

  it('refuses a leave confirm when the plan has no in/out', async () => {
    kiosk = (await both()).headers;
    const find = await handleFor(byEmail('anna@example.com'));
    expect(await view(await confirm([find]))).toMatchObject({ screen: 'welcome' });
    kit.clock.advance(60 * 60_000);
    const leave = await handleFor(byEmail('anna@example.com', { direction: 'out' }));
    await setLimit(kit.env.DB, kit.org.id, 'scanning.rules', 0);
    expect((await confirm([leave])).status).toBe(403);
  });
});

describe('confirm', () => {
  it('checks the guest in, and out again through a leave handle', async () => {
    const inOut = await pairKiosk(
      kit,
      templateId,
      {},
      { settings: { checkIn: { mode: 'in_out' }, direction: 'both' } },
    );
    kiosk = inOut.headers;
    const find = await handleFor(byEmail('anna@example.com'));
    expect(await view(await confirm([find]))).toMatchObject({ screen: 'welcome' });
    kit.clock.advance(60 * 60_000);
    const leave = await handleFor(byEmail('anna@example.com', { direction: 'out' }));
    expect(leave).not.toBe('');
    expect(await view(await confirm([leave]))).toMatchObject({ screen: 'goodbye' });
  });

  it('offers no leave handle for a pass that is not in', async () => {
    expect(await view(await lookup(byEmail('anna@example.com', { direction: 'out' })))).toEqual({
      screen: 'see_desk',
    });
  });

  it('refuses a find handle mixed with a leave handle', async () => {
    const find = await handleFor(byEmail('anna@example.com'));
    expect(await view(await confirm([find]))).toMatchObject({ screen: 'welcome' });
    const leave = await handleFor(byEmail('anna@example.com', { direction: 'out' }));
    const find2 = await handleFor(byEmail('anna@example.com'));
    expect(await view(await confirm([leave, find2]))).toEqual({ screen: 'see_desk' });
  });
});

describe('limits', () => {
  it('hides the screen for 10 minutes after 30 misses', async () => {
    for (let i = 0; i < 30; i++) {
      const v = await view(await lookup(byEmail('nobody@example.com')));
      expect(v.screen).toBe('see_desk');
      if (i % 3 === 2) kit.clock.advance(LOCK_MS + 1);
    }
    expect((await view(await lookup(byEmail('nobody@example.com')))).screen).toBe('locked');
  });

  it('spends one hourly budget per org across kiosks', async () => {
    await run(
      kit.env.DB,
      `INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES ('platform', 'scan.lookupsPerHour', '20', 0)`,
      [],
    );
    clearSettingsCache(kit.env.DB);
    const other = await pairKiosk(kit, templateId);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      statuses.push((await lookup(byEmail('anna@example.com'))).status);
      statuses.push((await lookup(byEmail('anna@example.com'), other.headers)).status);
    }
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    expect(statuses.slice(0, 20).every((s) => s === 200)).toBe(true);
  });
});

describe('staff lookup', () => {
  it('answers under a PIN session', async () => {
    const staff = await pairKiosk(kit, templateId, {}, { settings: { staffSignIn: true } });
    const boss = await kit.staff('desk');
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?), staff_seen_at = ? WHERE id = ?',
      [boss.id, now, boss.id, now, staff.id],
    );
    const res = await post('/kiosk/staff/lookup', { q: 'Anna' }, staff.headers);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { handle: string }[] };
    expect(body.items.length).toBeGreaterThan(0);
    // A staff handle is not a guest's: the kiosk's own confirm refuses it.
    expect(await view(await confirm([body.items[0]?.handle ?? ''], staff.headers))).toEqual({
      screen: 'see_desk',
    });
  });
});
