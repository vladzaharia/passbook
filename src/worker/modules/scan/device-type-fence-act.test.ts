import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { countD1 } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { afterBatch } from './batch-interceptor-test-support.ts';
import { resetGuardCache } from './guard-cache.ts';
import { workspace } from './repo-session-activity-authority-test-fixtures.ts';
import { codeOf, key, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let tpl: string;
beforeAll(async () => {
  kit = await setupScanKit();
  tpl = await kit.scanTemplate('Fence acts', {
    actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in', repeat: 'always' }],
  });
});
beforeEach(resetGuardCache);

type Pass = Awaited<ReturnType<ScanKit['scanPass']>>;
const body = (p: Pass) => ({
  input: codeOf(p),
  clientTs: kit.clock.now(),
  idempotencyKey: key(),
  actionId: 'check_in',
});
const act = (headers: Record<string, string>, p: Pass) =>
  kit.post({ ...headers, 'x-scan-type': 'scanner' }, '/actions', body(p));
const problem = async (res: Response) => ({
  status: res.status,
  code: ((await res.clone().json()) as { code?: string }).code ?? null,
});
// The committed effect of a switch to Operator: the surface moves and the trigger bumps `config_epoch`.
const switchToOperator = (db: D1Database, id: string) =>
  run(
    db,
    "UPDATE scanning_devices SET surface = 'operator', effective_surface = 'operator' WHERE scanner_id = ? AND surface <> 'operator'",
    [id],
  );
async function device() {
  const s = await kit.scanner({ templateIds: [tpl] });
  await workspace(kit, s, { templateIds: [tpl] });
  return s;
}
const scans = async (p: Pass) =>
  (
    await first<{ n: number }>(kit.env.DB, 'SELECT count(*) AS n FROM scans WHERE pass_id = ?', [
      p.id,
    ])
  )?.n;
const TOKEN_READ = 'FROM scanners WHERE token_prefix';
const CLAIM = 'race:scan-claim';

describe('the type fence on an act', () => {
  it('refuses the old header on the grant fast path, served from the cache entry, and writes no scan', async () => {
    const s = await device();
    const before = await kit.scanPass(tpl);
    expect((await act(s.headers, before)).status).toBe(200);
    await switchToOperator(kit.env.DB, s.id);
    const p = await kit.scanPass(tpl);
    const counted = countD1(kit.env.DB);
    const original = kit.env.DB;
    Object.assign(kit.env, { DB: counted.db });
    let res: Response;
    try {
      res = await act(s.headers, p);
    } finally {
      Object.assign(kit.env, { DB: original });
    }
    expect(await problem(res)).toEqual({ status: 409, code: 'DEVICE_TYPE_CHANGED' });
    const log = counted.tripLog();
    const firstClaim = log.findIndex((t) => t.some((x) => x.includes(CLAIM)));
    const firstGuardRead = log.findIndex((t) => t.some((x) => x.includes(TOKEN_READ)));
    // The claim ran on the cached reads, before any guard read: the entry was what the first try hit.
    expect(firstClaim).toBeGreaterThanOrEqual(0);
    expect(firstGuardRead).toBeGreaterThan(firstClaim);
    expect(await scans(p)).toBe(0);
    expect(await scans(before)).toBe(1);
  });

  it('an act in flight while the switch commits does not complete as the old type', async () => {
    const s = await device();
    const p = await kit.scanPass(tpl);
    const { result: res } = await afterBatch(
      kit.env,
      TOKEN_READ,
      async (db) => void (await switchToOperator(db, s.id)),
      () => act(s.headers, p),
    );
    // The claim refuses on the moved epoch; the device's next act then meets the fence.
    expect(await problem(res)).toEqual({ status: 409, code: 'SCAN_CONFIG_CHANGED' });
    expect(await scans(p)).toBe(0);
    expect(await problem(await act(s.headers, p))).toEqual({
      status: 409,
      code: 'DEVICE_TYPE_CHANGED',
    });
    expect(await scans(p)).toBe(0);
  });
});
