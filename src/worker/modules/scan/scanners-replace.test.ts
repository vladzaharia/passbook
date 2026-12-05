import { describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeOrg, makeScanner } from '../../../../test/helpers/index.ts';
import type { ApiScope } from '../../platform/auth.ts';
import { first, run } from '../../platform/db.ts';
import {
  admin,
  auditActions,
  consoleCall,
  cookieOf,
  create,
  device,
  clock,
  env,
  f,
  fake,
  orgId,
  pairCall,
  send,
  setupScannerFixture,
} from './scanners-split-test-fixtures.ts';

setupScannerFixture();

const pairNew = async (name: string) => {
  const { body, res } = await create({ name });
  expect(res.status, await res.clone().text()).toBe(201);
  const paired = await pairCall('', body.pairing?.code ?? '');
  expect(paired.status, await paired.clone().text()).toBe(200);
  return { id: body.id, token: cookieOf(paired).token };
};
const readType = (token: string) =>
  send('GET', '/api/v1/scan/device/type', {
    ...device(),
    cookie: `__Host-wallet_scan=${token}`,
  });
const mint = (id: string, replaces?: string, headers = admin()) =>
  consoleCall('POST', `/${id}/pairing`, replaces ? { replaces } : undefined, headers);
const codeOf = async (res: Response) => ((await res.json()) as { code: string }).code;

describe('replacing a device', () => {
  it('mints with replaces, revokes the old device on redeem and stores the id', async () => {
    const old = await pairNew('Lobby kiosk');
    const fresh = await create({ name: 'New kiosk' });
    const res = await mint(fresh.body.id, old.id);
    expect(res.status).toBe(200);
    const code = await codeOf(res);
    expect((await mint(fresh.body.id)).status).toBe(200);
    expect((await mint(fresh.body.id, old.id)).status).toBe(200);
    const paired = await pairCall('', await codeOf(await mint(fresh.body.id, old.id)));
    expect(paired.status).toBe(200);
    // The earlier code was replaced by the later one.
    expect((await pairCall('', code)).status).toBe(400);
    const row = await first<{ replaces_id: string }>(
      env.DB,
      'SELECT replaces_id FROM scanners WHERE id = ?',
      [fresh.body.id],
    );
    expect(row?.replaces_id).toBe(old.id);
    const gone = await first<{ revoked_at: number; revoked_reason: string }>(
      env.DB,
      'SELECT revoked_at, revoked_reason FROM scanners WHERE id = ?',
      [old.id],
    );
    expect(gone?.revoked_reason).toBe('removed');
    expect(gone?.revoked_at).toBeGreaterThan(0);
    expect(await auditActions()).toContain('scanner.replaced');
    // The old device hears removed; the new one reads replaces.
    const oldRead = await readType(old.token);
    expect(oldRead.status).toBe(401);
    const read = (await (await readType(cookieOf(paired).token)).json()) as { replaces?: string };
    expect(read.replaces).toBe(old.id);
  });

  it('returns replaces only to the new device, and not before the code is redeemed', async () => {
    const old = await pairNew('Door A');
    const other = await pairNew('Door B');
    const fresh = await create({ name: 'New door' });
    await mint(fresh.body.id, old.id);
    const before = (await (await readType(other.token)).json()) as Record<string, unknown>;
    expect(before.replaces).toBeUndefined();
    const paired = await pairCall('', await codeOf(await mint(fresh.body.id, old.id)));
    const mine = (await (await readType(cookieOf(paired).token)).json()) as Record<string, unknown>;
    expect(mine.replaces).toBe(old.id);
    const others = (await (await readType(other.token)).json()) as Record<string, unknown>;
    expect(others.replaces).toBeUndefined();
  });

  it('refuses a second replacement of the same device', async () => {
    const old = await pairNew('Door');
    const a = await create({ name: 'A' });
    const b = await create({ name: 'B' });
    const codeA = await codeOf(await mint(a.body.id, old.id));
    const codeB = await codeOf(await mint(b.body.id, old.id));
    expect((await pairCall('', codeA)).status).toBe(200);
    expect((await pairCall('', codeB)).status).toBe(400);
    await expectProblem(await mint(b.body.id, old.id), 404, 'SCANNER_NOT_FOUND');
    const stored = await first<{ revoked_reason: string }>(
      env.DB,
      'SELECT revoked_reason FROM scanners WHERE id = ?',
      [old.id],
    );
    expect(stored?.revoked_reason).toBe('removed');
  });

  it('404s a device of another org, another mode, a revoked one and itself', async () => {
    const fresh = await create({ name: 'New' });
    const otherOrg = await makeScanner(f, { orgId: (await makeOrg(f)).id });
    await expectProblem(await mint(fresh.body.id, otherOrg.id), 404, 'SCANNER_NOT_FOUND');
    const testMode = await create({ name: 'Test door' }, admin('test'));
    await expectProblem(await mint(fresh.body.id, testMode.body.id), 404, 'SCANNER_NOT_FOUND');
    const revoked = await pairNew('Revoked');
    expect((await consoleCall('POST', `/${revoked.id}/revoke`)).status).toBeLessThan(300);
    await expectProblem(await mint(fresh.body.id, revoked.id), 404, 'SCANNER_NOT_FOUND');
    await expectProblem(await mint(fresh.body.id, fresh.body.id), 404, 'SCANNER_NOT_FOUND');
    await expectProblem(await mint(fresh.body.id, 'nope'), 404, 'SCANNER_NOT_FOUND');
    const stored = await first<{ replaces_id: string | null }>(
      env.DB,
      'SELECT replaces_id FROM scanners WHERE id = ?',
      [fresh.body.id],
    );
    expect(stored?.replaces_id).toBeNull();
  });

  it('the triggers refuse a cross-org and a cross-mode value, on update and on insert', async () => {
    const foreign = await makeScanner(f, { orgId: (await makeOrg(f)).id });
    const live = await create({ name: 'Live' });
    const test = await create({ name: 'Test door' }, admin('test'));
    const set = (id: string, other: string) =>
      run(env.DB, 'UPDATE scanners SET replaces_id = ? WHERE id = ?', [other, id]);
    await expect(set(live.body.id, foreign.id)).rejects.toThrow(/same org and mode/);
    await expect(set(live.body.id, live.body.id)).rejects.toThrow(/same org and mode/);
    await expect(set(live.body.id, test.body.id)).rejects.toThrow(/same org and mode/);
    const insert = (other: string) =>
      run(
        env.DB,
        `INSERT INTO scanners (id, org_id, mode, kind, device_role, name, time_zone, created_at, updated_at, replaces_id)
         VALUES (?, ?, 'live', 'device', 'scan', ?, 'UTC', 1, 1, ?)`,
        [f.ids.id(), orgId, `Row ${f.ids.token(3)}`, other],
      );
    await expect(insert(foreign.id)).rejects.toThrow(/same org and mode/);
    await expect(insert(test.body.id)).rejects.toThrow(/same org and mode/);
    await expect(insert(live.body.id)).resolves.toBeDefined();
  });

  it('two codes for the same device redeemed at once: one wins, one audit', async () => {
    const old = await pairNew('Race');
    const a = await create({ name: 'A' });
    const b = await create({ name: 'B' });
    const codeA = await codeOf(await mint(a.body.id, old.id));
    const codeB = await codeOf(await mint(b.body.id, old.id));
    const done = await Promise.all([pairCall('', codeA), pairCall('', codeB)]);
    expect(done.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await auditActions()).filter((x) => x === 'scanner.replaced')).toHaveLength(1);
  });

  it('who may mint: a scanning:write key and a Test key are refused, a Live admin key works, another org gets 404', async () => {
    fake.bindApiKeys(env, clock);
    const old = await pairNew('Keyed');
    const fresh = await create({ name: 'Fresh' });
    const key = (scopes: ApiScope[], over: { orgId?: string; mode?: 'test' } = {}) =>
      fake.apiKey({ orgId, scopes, ...over });
    expect((await mint(fresh.body.id, old.id, key(['scanning:write']))).status).toBe(403);
    expect(
      (await mint(fresh.body.id, old.id, key(['scanning:admin'], { mode: 'test' }))).status,
    ).toBe(404);
    const other = (await makeOrg(f)).id;
    expect(
      (await mint(fresh.body.id, old.id, key(['scanning:admin'], { orgId: other }))).status,
    ).toBe(404);
    expect((await mint(fresh.body.id, old.id, key(['scanning:admin']))).status).toBe(200);
  });

  it('an app-client session mints with a fresh sign-in and not with a stale one', async () => {
    const resolve = fake.stores.sessions.resolve.bind(fake.stores.sessions);
    fake.stores.sessions.resolve = async (...args) => {
      const s = await resolve(...args);
      return s ? { ...s, client: 'app' as const } : s;
    };
    try {
      const old = await pairNew('App');
      const fresh = await create({ name: 'Fresh' });
      expect((await mint(fresh.body.id, old.id)).status).toBe(200);
      const stale = fake.session({
        userId,
        roles: ['admin', 'user'],
        authTime: clock.now() - 11 * 60_000,
      });
      await expectProblem(await mint(fresh.body.id, old.id, stale), 403, 'STEP_UP_REQUIRED');
    } finally {
      fake.stores.sessions.resolve = resolve;
    }
  });

  it('a mode move, a re-pair, or a revoke and restore between mint and redeem voids the code', async () => {
    const moves: [string, (id: string) => Promise<unknown>][] = [
      ['mode move', (id) => consoleCall('POST', `/${id}/mode`, { mode: 'test' })],
      ['re-pair', async (id) => pairCall('', await codeOf(await mint(id)))],
      [
        'revoke and restore',
        async (id) => {
          await consoleCall('POST', `/${id}/revoke`);
          await mint(id, undefined, admin()).then(() => undefined);
          await consoleCall('POST', `/${id}/pairing?restore=true`);
        },
      ],
    ];
    for (const [label, move] of moves) {
      const old = await pairNew(`Moves ${label}`);
      const fresh = await create({ name: `Fresh ${label}` });
      const code = await codeOf(await mint(fresh.body.id, old.id));
      await move(old.id);
      const res = await pairCall('', code);
      expect(res.status, label).toBe(400);
      const stored = await first<{ revoked_reason: string | null }>(
        env.DB,
        'SELECT revoked_reason FROM scanners WHERE id = ?',
        [old.id],
      );
      expect(stored?.revoked_reason, label).not.toBe('removed');
    }
  });

  it('closes the old device live socket and clears its staff binding and device key', async () => {
    const old = await pairNew('Kicked');
    await run(env.DB, 'UPDATE scanners SET staff_id = ?, staff_since = ? WHERE id = ?', [
      userId,
      clock.now(),
      old.id,
    ]).catch(() => undefined);
    const info = vi.spyOn(console, 'info');
    const fresh = await create({ name: 'Fresh' });
    const paired = await pairCall('', await codeOf(await mint(fresh.body.id, old.id)));
    expect(paired.status).toBe(200);
    const kicked = info.mock.calls.some(
      ([line]) => String(line).includes('scan.live_kicked') && String(line).includes(old.id),
    );
    info.mockRestore();
    expect(kicked).toBe(true);
    const row = await first<{ staff_id: string | null; key: string | null }>(
      env.DB,
      `SELECT s.staff_id, (SELECT d.device_key FROM scanning_devices d WHERE d.scanner_id = s.id) AS key FROM scanners s WHERE s.id = ?`,
      [old.id],
    );
    expect(row?.staff_id).toBeNull();
    expect(row?.key ?? null).toBeNull();
  });

  it('a plain mint after a replacement clears replaces and its epoch', async () => {
    const old = await pairNew('Gone');
    const fresh = await create({ name: 'Fresh' });
    const paired = await pairCall('', await codeOf(await mint(fresh.body.id, old.id)));
    const token = cookieOf(paired).token;
    expect(((await (await readType(token)).json()) as { replaces?: string }).replaces).toBe(old.id);
    expect((await mint(fresh.body.id)).status).toBe(200);
    const row = await first<{ replaces_id: string | null; replaces_epoch: number | null }>(
      env.DB,
      'SELECT replaces_id, replaces_epoch FROM scanners WHERE id = ?',
      [fresh.body.id],
    );
    expect(row).toEqual({ replaces_id: null, replaces_epoch: null });
    const again = await readType(token);
    expect(((await again.json()) as { replaces?: string }).replaces).toBeUndefined();
  });

  it('an Idempotency-Key replay with another replaces body is refused', async () => {
    const one = await pairNew('One');
    const two = await pairNew('Two');
    const fresh = await create({ name: 'Fresh' });
    const key = { ...admin(), 'idempotency-key': 'replace-1' };
    expect((await mint(fresh.body.id, one.id, key)).status).toBe(200);
    await expectProblem(await mint(fresh.body.id, two.id, key), 422, 'IDEMPOTENCY_KEY_REUSED');
  });

  it('404s a terminal and a console admin device', async () => {
    const fresh = await create({ name: 'Fresh' });
    const terminal = await makeScanner(f, { orgId, kind: 'terminal' });
    await expectProblem(await mint(fresh.body.id, terminal.id), 404, 'SCANNER_NOT_FOUND');
    const console = await pairNew('Console');
    await run(
      env.DB,
      'INSERT INTO scanner_setups (scanner_id, org_id, mode, admin_session, admin_user_id) VALUES (?, ?, ?, 1, ?)',
      [console.id, orgId, 'live', userId],
    );
    await expectProblem(await mint(fresh.body.id, console.id), 404, 'SCANNER_NOT_FOUND');
  });
});
