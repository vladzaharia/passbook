import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import { first } from '../../platform/db.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { lookupNeedsApproval } from './accepted.ts';
import { act, CHECK_IN, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { scannerActor, withRole } from './actor.ts';
import { getScanner } from './repo-device.ts';
import { candidateById } from './repo-lookup.ts';
import { readScannerScope } from './repo-scope.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key, proofedScanActor } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const STEP_MS = 600_000;

async function door(set: AcceptedCodeKind[]) {
  const tpl = await kit.scanTemplate('Retry', { actions: [CHECK_IN] });
  const scanner = await kit.scanner({
    templateIds: [tpl],
    settings: { checkIn: { acceptedCodes: set } },
  });
  return { tpl, headers: scanner.headers };
}

/** Fails the Nth `batch` call once, as a D1 outage between the claim and the answer would. */
async function failingOnce<T>(at: number, body: () => Promise<T>): Promise<T> {
  const real = kit.env.DB;
  let calls = 0;
  kit.env.DB = new Proxy(real, {
    get(target, property) {
      if (property === 'batch')
        return async (statements: D1PreparedStatement[]) => {
          calls += 1;
          if (calls === at) throw new Error('D1 went away');
          return target.batch(statements);
        };
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  try {
    return await body();
  } finally {
    kit.env.DB = real;
  }
}

const stateOf = (idempotencyKey: string) =>
  first<{ state: string }>(kit.env.DB, 'SELECT state FROM scans WHERE idempotency_key = ?', [
    idempotencyKey,
  ]);

describe('a retried claim verifies the LiveCode again', () => {
  async function failedClaim(
    idempotencyKey: string,
    headers: Record<string, string>,
    code: string,
  ) {
    const clientTs = kit.clock.now();
    const input = { code, method: 'camera' };
    // The claim batch and the rolling mark come first; the third batch is the evaluation's own.
    const first1 = await failingOnce(3, () => act(headers, input, { idempotencyKey, clientTs }));
    expect(first1.status).toBeGreaterThanOrEqual(500);
    expect((await stateOf(idempotencyKey))?.state).not.toBe('done');
    return { input, clientTs };
  }

  it('refuses a retry whose LiveCode went stale between the attempts', async () => {
    const { tpl, headers } = await door(['live']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const idempotencyKey = key();
    const { input, clientTs } = await failedClaim(idempotencyKey, headers, await seeded.code('G'));
    kit.clock.set(kit.clock.now() + 40 * STEP_MS);
    const retry = await out(await act(headers, input, { idempotencyKey, clientTs }));
    expect(retry).toMatchObject({ kind: 'refused', reason: 'code_expired' });
    expect(JSON.stringify(retry)).not.toContain(pass.id);
  });

  it('admits a retry whose LiveCode still holds', async () => {
    const { tpl, headers } = await door(['live']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const idempotencyKey = key();
    const { input, clientTs } = await failedClaim(idempotencyKey, headers, await seeded.code('G'));
    kit.clock.set(kit.clock.now() + 20_000);
    const retry = await out(await act(headers, input, { idempotencyKey, clientTs }));
    expect(retry).toMatchObject({ kind: 'ok', code: 'live', liveCode: 'verified' });
  });
});

describe('a door whose layers cannot be read', () => {
  afterEach(() => clearSettingsCache(kit.env.DB));

  it('never admits when the org default cannot be read', async () => {
    const tpl = await kit.scanTemplate('Unreadable', { actions: [CHECK_IN] });
    const scanner = await kit.scanner({ templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const code = await seeded.code('G');
    clearSettingsCache(kit.env.DB);
    const real = kit.env.DB;
    kit.env.DB = new Proxy(real, {
      get(target, property) {
        if (property === 'prepare')
          return (sql: string) => {
            if (/FROM settings/i.test(sql)) throw new Error('settings unavailable'); // sql-shape
            return target.prepare(sql);
          };
        const value = Reflect.get(target, property, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    let res: Response | null = null;
    try {
      res = await act(scanner.headers, { code, method: 'camera' });
    } finally {
      kit.env.DB = real;
    }
    expect(res.status === 200 ? (await out(res)).kind : 'error').not.toBe('ok');
  });
});

describe('Look up approval fails closed', () => {
  it('asks for approval when the pass state or the set is unknown', async () => {
    const tpl = await kit.scanTemplate('Lookup closed', { actions: [CHECK_IN] });
    const s = await kit.scanner({ templateIds: [tpl] });
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    const row = await getScanner(kit.env.DB, s.id);
    if (!row) throw new Error('Missing scanner');
    const scope = await readScannerScope(kit.env.DB, row, null);
    const actor = await proofedScanActor(
      kit.ctx,
      withRole(scannerActor(kit.ctx, row, 'live', 'cookie', scope), null),
    );
    const found = await candidateById(kit.env.DB, kit.org.id, pass.id);
    if (!found) throw new Error('no candidate');
    const input = { passId: pass.id, method: 'manual' as const };
    // Unknown LiveCode state is read, not assumed off; an unreadable template snapshot leaves no set.
    const unknown = { ...found, rollingOn: undefined, templateSnapshot: null };
    expect(await lookupNeedsApproval(kit.ctx, actor, unknown, input, undefined, {})).toBe(true);
    // A pass with LiveCode off stays unchanged.
    const off = { ...found, rollingOn: false, templateSnapshot: null };
    expect(await lookupNeedsApproval(kit.ctx, actor, off, input, undefined, {})).toBe(false);
  });
});
