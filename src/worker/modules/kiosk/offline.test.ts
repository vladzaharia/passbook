import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import {
  KioskBatchResultSchema,
  KioskRosterSchema,
} from '../../../shared/contracts/scan-kiosk-api.ts';
import { CLIENT_TS_MAX_AGE_MS } from '../../../shared/scan-offline.ts';
import { all } from '../../platform/db.ts';
import { CHECK_IN, kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { codeOf, key } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

let tpl: string;

const LIST = { offline: true, whenOffline: 'list' } as const;
const IN = { direction: 'in' } as const;
const pair = (over: Parameters<typeof pairKiosk>[2] = IN) =>
  pairKiosk(kit, tpl, over, { settings: LIST });
const item = (code: string, over = {}) => ({
  idempotencyKey: key(),
  code,
  method: 'camera' as const,
  clientTs: kit.clock.now(),
  ...over,
});
const scansOf = (passId: string) =>
  all<{ via: string | null }>(kit.env.DB, 'SELECT via FROM scans WHERE pass_id = ?', [passId]);

beforeAll(setupActionFixture);
beforeEach(async () => {
  tpl = await kit.scanTemplate('Ticket', { actions: [CHECK_IN] });
});

describe('GET /scan/kiosk/roster', () => {
  it('lists hashes, status and state only', async () => {
    const kiosk = await pair();
    await kit.scanPass(tpl);
    const res = await kit.get(kiosk.headers, '/kiosk/roster');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(KioskRosterSchema.safeParse(body).success).toBe(true);
    const { entries } = body as { entries: Record<string, unknown>[] };
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries)
      expect(Object.keys(e).every((k) => ['h', 'status', 'state', 'day'].includes(k))).toBe(true);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('refuses a staff scanner', async () => {
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    await expectProblem(await kit.get(scanner.headers, '/kiosk/roster'), 403, 'KIOSK_ONLY');
  });

  it('refuses a kiosk that does not qualify', async () => {
    const both = await pair({ direction: 'both' });
    await expectProblem(await kit.get(both.headers, '/kiosk/roster'), 409, 'OFFLINE_OFF');
    const noPass = await pair({
      direction: 'in',
      entries: { pass: false, findMe: true, code: false, walkIn: false, leaving: false },
    });
    await expectProblem(await kit.get(noPass.headers, '/kiosk/roster'), 409, 'OFFLINE_OFF');
  });

  it('refuses a session that is not on the offline list', async () => {
    const kiosk = await pairKiosk(kit, tpl, IN);
    await expectProblem(await kit.get(kiosk.headers, '/kiosk/roster'), 409, 'OFFLINE_OFF');
  });
});

describe('POST /scan/kiosk/batch', () => {
  it('records a listed read as a kiosk scan and answers only synced', async () => {
    const kiosk = await pair();
    const pass = await kit.scanPass(tpl);
    const roster = (await (await kit.get(kiosk.headers, '/kiosk/roster')).json()) as {
      asOf: number;
      validUntil: number;
      sig: string;
    };
    const one = item(codeOf(pass).code);
    const res = await kit.post(kiosk.headers, '/kiosk/batch', {
      items: [one],
      roster: { asOf: roster.asOf, validUntil: roster.validUntil, sig: roster.sig },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(KioskBatchResultSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ items: [{ idempotencyKey: one.idempotencyKey, synced: true }] });
    expect(await scansOf(pass.id)).toEqual([{ via: 'kiosk_scan' }]);
  });

  it('is idempotent on replay', async () => {
    const kiosk = await pair();
    const pass = await kit.scanPass(tpl);
    const one = item(codeOf(pass).code);
    const r = (await (await kit.get(kiosk.headers, '/kiosk/roster')).json()) as {
      asOf: number;
      validUntil: number;
      sig: string;
    };
    const roster = { asOf: r.asOf, validUntil: r.validUntil, sig: r.sig };
    for (let i = 0; i < 2; i++) {
      const res = await kit.post(kiosk.headers, '/kiosk/batch', { items: [one], roster });
      expect(res.status).toBe(200);
    }
    expect(await scansOf(pass.id)).toHaveLength(1);
  });

  it('records a read with no valid roster stamp as refused and acts on nothing', async () => {
    const kiosk = await pair();
    const pass = await kit.scanPass(tpl);
    const bare = item(codeOf(pass).code);
    const forged = item(codeOf(pass).code);
    const r = (await (await kit.get(kiosk.headers, '/kiosk/roster')).json()) as {
      asOf: number;
      validUntil: number;
    };
    expect((await kit.post(kiosk.headers, '/kiosk/batch', { items: [bare] })).status).toBe(200);
    const bad = { asOf: r.asOf, validUntil: r.validUntil, sig: 'forged' };
    expect(
      (await kit.post(kiosk.headers, '/kiosk/batch', { items: [forged], roster: bad })).status,
    ).toBe(200);
    expect(await scansOf(pass.id)).toHaveLength(0);
    const rows = await all<{ door: string; scan_id: string | null }>(
      kit.env.DB,
      'SELECT door, scan_id FROM scan_offline_reads WHERE idempotency_key IN (?, ?)',
      [bare.idempotencyKey, forged.idempotencyKey],
    );
    expect(rows).toEqual([
      { door: 'refused', scan_id: null },
      { door: 'refused', scan_id: null },
    ]);
  });

  it('keeps a read older than the window from checking anyone in', async () => {
    const kiosk = await pair();
    const pass = await kit.scanPass(tpl);
    const old = item(codeOf(pass).code, { clientTs: kit.clock.now() - CLIENT_TS_MAX_AGE_MS - 1 });
    const res = await kit.post(kiosk.headers, '/kiosk/batch', { items: [old] });
    expect(res.status).toBe(200);
    expect(await scansOf(pass.id)).toHaveLength(0);
  });

  it('refuses a staff scanner and a kiosk that does not qualify', async () => {
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const body = { items: [item('x')] };
    await expectProblem(await kit.post(scanner.headers, '/kiosk/batch', body), 403, 'KIOSK_ONLY');
    const both = await pair({ direction: 'both' });
    await expectProblem(await kit.post(both.headers, '/kiosk/batch', body), 409, 'OFFLINE_OFF');
  });

  it('rejects fields the kiosk schema does not name', async () => {
    const kiosk = await pair();
    const res = await kit.post(kiosk.headers, '/kiosk/batch', {
      items: [item('x', { override: true })],
    });
    expect(res.status).toBe(422);
  });
});
