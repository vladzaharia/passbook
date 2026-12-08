import { beforeEach, describe, expect, it, vi } from 'vitest';
import { guestCodeOf } from '../../../../test/helpers/guest-code.ts';
import { all, run } from '../../platform/db.ts';
import { ACCESS } from '../scan/access-test-fixtures.ts';
import { CHECK_IN } from '../scan/act-test-fixtures.ts';
import { type ScanKit, setupScanKit } from '../scan/test-kit.ts';
import { ORG_CODE_MISSES_PER_HOUR } from './code-caps.ts';
import { RESPONSE_FLOOR_MS } from './lookup-floor.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let kit: ScanKit;
let tpl: string;

const withCode = {
  entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true },
};
const WRONG = { code: 'ZZZZZZ' };
const kioskPost = (headers: Record<string, string>, body: unknown) =>
  kit.post(headers, '/kiosk/code', body);

/** Status, body and every header but the per-request ones: what a guesser can see. */
async function seen(res: Response) {
  const headers = Object.fromEntries(res.headers);
  for (const volatile of ['date', 'x-request-id', 'cf-ray']) delete headers[volatile];
  for (const [name, value] of Object.entries(headers))
    headers[name] = value.replace(/'nonce-[^']*'/g, "'nonce-x'");
  return { status: res.status, body: await res.text(), headers };
}

/** Sum of this org's counter rows whose key starts with `prefix` (or, for the scan counter, holds the org id). */
async function total(prefix: string, holds = ''): Promise<number> {
  const rows = await all<{ n: number }>(
    kit.env.DB,
    'SELECT COALESCE(SUM(count), 0) AS n FROM counters WHERE key LIKE ? AND key LIKE ?',
    [`${prefix}%`, `%${holds}%`],
  );
  return rows[0]?.n ?? 0;
}

async function issue(mode: 'live' | 'test' = 'live') {
  const pass = await kit.scanPass(tpl, { plan: 'guest', firstName: 'Anna' }, { mode });
  return await guestCodeOf(kit.env, pass);
}

beforeEach(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Guest card', {
    actions: [CHECK_IN],
    access: ACCESS,
    roles: { guestCode: 'memberNo' },
  });
});

describe('code entry indistinguishability', () => {
  it('answers a code the scan cap refuses exactly as an unknown one, and settles the miss', async () => {
    const code = await issue();
    const expired = await issue();
    await run(kit.env.DB, 'UPDATE pass_guest_codes SET expires_at = ? WHERE 1 = 1', [
      kit.clock.now() - 1,
    ]);
    const live = await issue();
    const other = await issue('test');
    const sleep = vi.spyOn(kit.clock, 'sleep');
    const answers = [];
    for (const body of [WRONG, { code: expired }, { code: other }]) {
      const device = await pairKiosk(kit, tpl, withCode);
      answers.push(await seen(await kioskPost(device.headers, body)));
    }
    // The device's shared scan counter is at its cap: the existing code reaches resolveOutcome, which throws.
    const refused = await pairKiosk(kit, tpl, withCode);
    await kioskPost(refused.headers, WRONG);
    await run(
      kit.env.DB,
      "UPDATE counters SET count = 30 WHERE key LIKE 'scan:miss:%' AND key LIKE ?",
      [`%${kit.org.id}%`],
    );
    const before = await total(`kiosk:miss:${refused.id}`);
    sleep.mockClear();
    const existing = await seen(await kioskPost(refused.headers, { code: live }));
    expect(existing.status).toBe(200);
    expect(JSON.parse(existing.body)).toEqual({ screen: 'see_desk' });
    for (const answer of answers) expect(existing).toEqual(answer);
    expect(code).not.toBe(live);
    expect(await total(`kiosk:miss:${refused.id}`)).toBe(before + 1);
    expect(sleep.mock.calls.map(([ms]) => ms)).toContain(RESPONSE_FLOOR_MS);
  });
});

describe('counters', () => {
  it('keeps every counter at its exact value after a hit and after a miss', async () => {
    const code = await issue();
    const device = await pairKiosk(kit, tpl, withCode);
    expect(
      ((await (await kioskPost(device.headers, { code })).json()) as { screen: string }).screen,
    ).toBe('choose');
    expect(await total(`kiosk:miss:${device.id}`)).toBe(0);
    expect(await total('kiosk:code:h:', kit.org.id)).toBe(0);
    expect(await total('kiosk:code:d:', kit.org.id)).toBe(0);
    expect(await total('scan:miss:', kit.org.id)).toBe(0);
    await kioskPost(device.headers, WRONG);
    expect(await total(`kiosk:miss:${device.id}`)).toBe(1);
    expect(await total('kiosk:code:h:', kit.org.id)).toBe(1);
    expect(await total('kiosk:code:d:', kit.org.id)).toBe(1);
    expect(await total('scan:miss:', kit.org.id)).toBe(1);
  });

  it('keeps one day and hour budget across an org zone change in mid-day', async () => {
    const device = await pairKiosk(kit, tpl, withCode);
    await kioskPost(device.headers, WRONG);
    await run(
      kit.env.DB,
      "INSERT OR REPLACE INTO settings (scope, key, value, updated_at) VALUES (?, 'org.timeZone', ?, ?)",
      [`org:${kit.org.id}`, JSON.stringify('Pacific/Auckland'), kit.clock.now()],
    );
    await kioskPost(device.headers, WRONG);
    for (const prefix of ['kiosk:code:h:', 'kiosk:code:d:']) {
      const rows = await all<{ count: number }>(
        kit.env.DB,
        'SELECT count FROM counters WHERE key LIKE ?',
        [`${prefix}${kit.org.id}%`],
      );
      expect(rows.map((r) => r.count)).toEqual([2]);
    }
  });

  it('never lets parallel guesses past the org hourly cap', async () => {
    const devices = [];
    for (let i = 0; i < 10; i++) devices.push(await pairKiosk(kit, tpl, withCode));
    const [first, ...rest] = devices;
    await kioskPost(first?.headers ?? {}, WRONG);
    await run(kit.env.DB, 'UPDATE counters SET count = ? WHERE key = ?', [
      ORG_CODE_MISSES_PER_HOUR - 4,
      `kiosk:code:h:${kit.org.id}:live`,
    ]);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const screens = await Promise.all(
      rest.map(
        async (d) =>
          ((await (await kioskPost(d.headers, WRONG)).json()) as { screen: string }).screen,
      ),
    );
    expect(screens.filter((s) => s === 'see_desk')).toHaveLength(4);
    expect(screens.filter((s) => s === 'locked')).toHaveLength(5);
    expect(await total('kiosk:code:h:', kit.org.id)).toBe(ORG_CODE_MISSES_PER_HOUR);
    const lines = warn.mock.calls
      .map(([line]) => String(line))
      .filter((l) => l.includes('kiosk.code.org_cap_reached'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('KIOSK_CODE_ORG_CAP_HOUR');
    warn.mockRestore();
  });
});
