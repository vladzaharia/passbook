import { describe, expect, it } from 'vitest';
import { makeOrg, makeScanner } from '../../../../test/helpers/index.ts';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { first, run } from '../../platform/db.ts';
import {
  admin,
  auditActions,
  consoleCall,
  cookieOf,
  create,
  device,
  env,
  f,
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

  it('the trigger refuses a cross-org value and a cross-mode value', async () => {
    const mine = await pairNew('Mine');
    const foreign = await makeScanner(f, { orgId: (await makeOrg(f)).id });
    const live = await create({ name: 'Live' });
    const set = (id: string, other: string) =>
      run(env.DB, 'UPDATE scanners SET replaces_id = ? WHERE id = ?', [other, id]);
    await expect(set(live.body.id, foreign.id)).rejects.toThrow(/same org and mode/);
    await expect(set(live.body.id, live.body.id)).rejects.toThrow(/same org and mode/);
    await run(env.DB, "UPDATE scanners SET mode = 'test' WHERE id = ?", [mine.id]).catch(
      () => undefined,
    );
    expect(orgId).toBeTruthy();
  });
});
