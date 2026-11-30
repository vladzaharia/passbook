import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { act, kit } from './act-test-fixtures.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import {
  body,
  code,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { getScanner } from './repo-device.ts';
import { confirmStaff } from './repo-device-staff.ts';
import { STAFF_IDLE_MS } from './staff-limits.ts';
import { codeOf, key } from './test-kit.ts';

beforeAll(setupActionFixture);

const SET = { id: 'tier', label: 'Set tier', kind: 'set', input: 'tier', minRole: 'desk' } as const;

describe('confirmStaff re-checks the binding at commit (L1)', () => {
  it.each([
    [
      'the binding ended',
      (id: string) =>
        run(kit.env.DB, 'UPDATE scanners SET staff_until = ? WHERE id = ?', [
          kit.clock.now() - 1,
          id,
        ]),
    ],
    [
      'the binding went idle',
      (id: string) =>
        run(kit.env.DB, 'UPDATE scanners SET staff_seen_at = ? WHERE id = ?', [
          kit.clock.now() - STAFF_IDLE_MS - 1,
          id,
        ]),
    ],
  ])('refuses when %s between the read and the commit', async (_n, mutate) => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const scanner = await getScanner(kit.env.DB, s.first.id);
    if (!scanner) throw new Error('no scanner');
    const { result, fired } = await beforeBatch(
      kit.env,
      'staff_confirmed_at',
      () => mutate(s.first.id),
      () =>
        confirmStaff(kit.ctx, scanner, { id: s.staff.id, authEpoch: 1 }).then(
          () => 'applied',
          (e: Error) => e.message,
        ),
    );
    expect(fired).toBe(true);
    expect(result).toMatch(/Staff changed/);
  });

  it('refuses when the staff epoch moved between the read and the commit', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const scanner = await getScanner(kit.env.DB, s.first.id);
    if (!scanner) throw new Error('no scanner');
    const epoch = await first<{ e: number }>(
      kit.env.DB,
      'SELECT auth_epoch AS e FROM scan_staff WHERE id = ?',
      [s.staff.id],
    );
    const { result, fired } = await beforeBatch(
      kit.env,
      'staff_confirmed_at',
      () =>
        run(kit.env.DB, 'UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE id = ?', [
          s.staff.id,
        ]),
      () =>
        confirmStaff(kit.ctx, scanner, { id: s.staff.id, authEpoch: epoch?.e ?? 1 }).then(
          () => 'applied',
          (e: Error) => e.message,
        ),
    );
    expect(fired).toBe(true);
    expect(result).toMatch(/Staff changed/);
  });
});

describe('a redeem re-checks the requester device session at commit (L3)', () => {
  it('is refused when the requester left the request session between the read and the commit', async () => {
    const t = await kit.scanTemplate('Session fence', { actions: [SET] });
    const pass = await kit.scanPass(t, { tier: 'Silver' });
    const s = await makeHelpSession({ staffRole: 'door', templateIds: [t] });
    const elsewhere = await makeHelpSession({ templateIds: [t] });
    const answerer = await s.device('scan');
    await s.bind(answerer, 'manager');
    const input = codeOf(pass);
    const { request } = await body<{ request: Req }>(
      await raise(s.first.headers, {
        kind: 'approval',
        topic: 'act',
        act: {
          idempotencyKey: key(),
          actionId: 'tier',
          value: 'Gold',
          input,
          clientTs: kit.clock.now(),
        },
      }),
    );
    expect((await resolve(answerer.headers, request.id, 'approved', request.version)).status).toBe(
      200,
    );
    const { result, fired } = await beforeBatch(
      kit.env,
      "SET state = 'used'",
      (db) =>
        run(db, 'UPDATE scanning_devices SET session_id = ? WHERE scanner_id = ?', [
          elsewhere.sessionId,
          s.first.id,
        ]),
      () =>
        act(s.first.headers, input, {
          actionId: 'tier',
          value: 'Gold',
          approval: { requestId: request.id },
        }),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    expect(await code(result)).toBe('APPROVAL_GRANT_INVALID');
    const row = await first<{ state: string }>(
      kit.env.DB,
      'SELECT state FROM scan_help_requests WHERE id = ?',
      [request.id],
    );
    expect(row?.state).toBe('approved');
  });
});
