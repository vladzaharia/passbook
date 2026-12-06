import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeOrg, makeScanner, setLimit } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { guestTextOfPass } from '../quad-codes/guest-text.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { ORG_CODE_MISSES_PER_DAY, ORG_CODE_MISSES_PER_HOUR } from './code-caps.ts';
import { LOCK_MS } from './device-lock.ts';
import { mintGuest } from './guest-test-fixtures.ts';
import { RESPONSE_FLOOR_MS } from './lookup-floor.ts';
import { kioskSettings, pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let tpl: string;
let kiosk: Record<string, string>;
let kioskId: string;

const withCode = {
  entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
};
const post = (body: unknown, headers = kiosk) => kit.post(headers, '/kiosk/code', body);
const view = async (body: unknown, headers = kiosk) =>
  (await post(body, headers)).json() as Promise<{
    screen: string;
    rows?: { handle: string; firstName: string; serialTail: string }[];
  }>;
const WRONG = { code: '2222 2222' };

async function issue(mode: 'live' | 'test' = 'live') {
  const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' }, { mode });
  return { pass, code: await mintGuest(kit, pass, kit.clock.now() + 86_400_000) };
}

beforeEach(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
  const paired = await pairKiosk(kit, tpl, withCode);
  kiosk = paired.headers;
  kioskId = paired.id;
});

describe('guest code entry', () => {
  it('answers a handle and a first name for a live code, never the pass id', async () => {
    const { pass, code } = await issue();
    const res = await view({ code });
    expect(res.screen).toBe('choose');
    expect(res.rows).toHaveLength(1);
    expect(Object.keys(res.rows?.[0] ?? {}).sort()).toEqual(['firstName', 'handle', 'serialTail']);
    expect(res.rows?.[0]?.firstName).toBe('Anna');
    expect(JSON.stringify(res)).not.toContain(pass.id);
    expect(JSON.stringify(res)).not.toContain(code);
  });

  it('reads the code as typed: any case, spaces and hyphens', async () => {
    const { code } = await issue();
    const typed = code.replace(' ', '-').toLowerCase();
    expect((await view({ code: typed })).screen).toBe('choose');
  });

  it('spends its handle once, through confirm', async () => {
    const { code } = await issue();
    const handle = (await view({ code })).rows?.[0]?.handle ?? '';
    const ok = await kit.post(kiosk, '/kiosk/confirm', { handles: [handle] });
    expect(((await ok.json()) as { screen: string }).screen).toBe('welcome');
    const again = await kit.post(kiosk, '/kiosk/confirm', { handles: [handle] });
    expect(await again.json()).toEqual({ screen: 'see_desk' });
  });

  it('answers see_desk to an unknown code and an expired one', async () => {
    const { code } = await issue();
    expect(await view(WRONG)).toEqual({ screen: 'see_desk' });
    await run(kit.env.DB, "UPDATE pass_quad_codes SET expires_at = ? WHERE source = 'guest'", [
      kit.clock.now(),
    ]);
    expect(await view({ code })).toEqual({ screen: 'see_desk' });
  });

  it('gives identical bytes for every kind of miss, and each takes the lock budget', async () => {
    const retired = await issue();
    await mintGuest(kit, await kit.scanPass(tpl, { plan: 'guest' }));
    const voided = await issue();
    const nonGuest = await kit.scanPass(tpl, { plan: 'gold', firstName: 'Bo' });
    await run(kit.env.DB, "UPDATE passes SET status = 'voided' WHERE id = ?", [voided.pass.id]);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = ? WHERE pass_id = ?', [
      kit.clock.now(),
      retired.pass.id,
    ]);
    const expired = await issue();
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET expires_at = ? WHERE pass_id = ?', [
      kit.clock.now(),
      expired.pass.id,
    ]);
    const { quadText } = await import('../../../shared/quad-code.ts');
    const { quadOf } = await import('../quad-codes/derive.ts');
    const printOf = quadText(
      await quadOf(kit.env, {
        source: 'pass',
        orgId: kit.org.id,
        mode: 'live',
        fullKey: nonGuest.id,
        gen: 0,
        salt: 0,
      }),
    );
    const bodies: string[] = [];
    for (const code of [retired.code, expired.code, voided.code, printOf, '2222 2222']) {
      const device = await pairKiosk(kit, tpl, withCode);
      const res = await post({ code }, device.headers);
      bodies.push(`${res.status} ${await res.text()}`);
    }
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toContain('see_desk');
  });

  it('hashes the unspaced code: spacing, case and hyphens all reach the same row', async () => {
    const { code } = await issue();
    for (const typed of [code.replace(' ', ''), code.toLowerCase(), code.replace(' ', ' - ')]) {
      const device = await pairKiosk(kit, tpl, withCode);
      expect((await view({ code: typed }, device.headers)).screen).toBe('choose');
    }
  });

  it('answers see_desk to a code of another mode', async () => {
    const { code } = await issue('test');
    expect(await view({ code })).toEqual({ screen: 'see_desk' });
    const testKiosk = await pairKiosk(kit, tpl, withCode, { mode: 'test' });
    expect((await view({ code }, testKiosk.headers)).screen).toBe('choose');
  });

  it('answers see_desk to a code of another org', async () => {
    const { code } = await issue();
    const other = await makeOrg(kit.fx);
    await setLimit(kit.env.DB, other.id, 'scanning.selfCheckIn', 1);
    const device = await makeScanner(kit.fx, {
      orgId: other.id,
      deviceRole: 'kiosk',
      settings: { kiosk: kioskSettings(withCode) },
    });
    expect(await view({ code }, device.headers)).toEqual({ screen: 'see_desk' });
  });

  it('is off unless the kiosk offers code entry, and confirm honours that too', async () => {
    const { code } = await issue();
    const off = await pairKiosk(kit, tpl, { entries: { ...withCode.entries, code: false } });
    expect(await view({ code }, off.headers)).toEqual({ screen: 'see_desk' });
    const handle = (await view({ code })).rows?.[0]?.handle ?? '';
    await run(kit.env.DB, 'UPDATE scanners SET settings = ? WHERE id = ?', [
      JSON.stringify({ kiosk: kioskSettings({ entries: { ...withCode.entries, code: false } }) }),
      kioskId,
    ]);
    const res = await kit.post(kiosk, '/kiosk/confirm', { handles: [handle] });
    expect(await res.json()).toEqual({ screen: 'see_desk' });
  });

  it('refuses a device that is not a kiosk and a malformed code', async () => {
    const door = await kit.scanner({ deviceRole: 'scan' });
    expect((await post(WRONG, door.headers)).status).toBe(403);
    expect((await post({ code: 'abc' })).status).toBe(422);
  });
});

describe('guess caps', () => {
  it('locks the device after 3 misses, hit or not, and opens after 60 s', async () => {
    const { code } = await issue();
    for (let i = 0; i < 3; i++) expect(await view(WRONG)).toEqual({ screen: 'see_desk' });
    expect(await view({ code })).toEqual({ screen: 'locked' });
    kit.clock.advance(LOCK_MS + 1);
    expect((await view({ code })).screen).toBe('choose');
  });

  it('counts Find me misses and code misses on one device lock', async () => {
    for (let i = 0; i < 2; i++)
      await kit.post(kiosk, '/kiosk/lookup', { kind: 'email', value: 'no@example.com' });
    expect(await view(WRONG)).toEqual({ screen: 'see_desk' });
    expect(await view(WRONG)).toEqual({ screen: 'locked' });
  });

  it('does not count a hit', async () => {
    const { code } = await issue();
    for (let i = 0; i < 6; i++) expect((await view({ code })).screen).toBe('choose');
  });

  it('takes the code of a guest pass its create inserted', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' });
    const code = await guestTextOfPass(kit.ctx, pass);
    expect(code).not.toBeNull();
    expect((await view({ code })).screen).toBe('choose');
  });

  it('closes code entry on every kiosk of the org past the hourly cap', async () => {
    const { code } = await issue();
    await view(WRONG);
    await run(kit.env.DB, 'UPDATE counters SET count = ? WHERE key = ?', [
      ORG_CODE_MISSES_PER_HOUR,
      `kiosk:code:h:${kit.org.id}:live`,
    ]);
    const second = await pairKiosk(kit, tpl, withCode);
    expect(await view({ code })).toEqual({ screen: 'locked' });
    expect(await view({ code }, second.headers)).toEqual({ screen: 'locked' });
    kit.clock.advance(3_600_000);
    expect((await view({ code })).screen).toBe('choose');
  });

  it('closes code entry past the daily cap', async () => {
    const { code } = await issue();
    await view(WRONG);
    const key = `kiosk:code:d:${kit.org.id}:live`;
    await run(kit.env.DB, 'UPDATE counters SET count = ? WHERE key = ?', [
      ORG_CODE_MISSES_PER_DAY,
      key,
    ]);
    kit.clock.advance(LOCK_MS + 1);
    expect(await view({ code })).toEqual({ screen: 'locked' });
  });

  it('is counted by the host picker too: 429 past 60 calls in 10 minutes', async () => {
    let last = 200;
    for (let i = 0; i <= 60; i++) last = (await kit.get(kiosk, '/kiosk/hosts?q=ann')).status;
    expect(last).toBe(429);
  });
});

describe('response floor', () => {
  it('takes the floor on a hit, a miss, a lock, a cap and a disabled kiosk', async () => {
    const { code } = await issue();
    const sleep = vi.spyOn(kit.clock, 'sleep');
    const off = await pairKiosk(kit, tpl, { entries: { ...withCode.entries, code: false } });
    // hit, miss, miss, miss, then locked, then a kiosk with code entry off.
    const calls: [unknown, Record<string, string>?][] = [
      [{ code }],
      [WRONG],
      [WRONG],
      [WRONG],
      [WRONG],
      [{ code }, off.headers],
    ];
    for (const [body, headers] of calls) {
      const before = sleep.mock.calls.length;
      await post(body, headers);
      expect(sleep.mock.calls.slice(before).map(([ms]) => ms)).toContain(RESPONSE_FLOOR_MS);
    }
  });
});
