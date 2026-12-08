import { beforeAll, describe, expect, it } from 'vitest';
import { SCAN_REACH_FRESH_ACTIONS } from '../../../shared/contracts/scan-help-events.ts';
import { run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { act, kit, out, tpl } from './act-test-fixtures.ts';
import type { ScanActor } from './guard.ts';
import {
  body,
  code,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { requireFreshReach } from './reach-fresh.ts';
import { codeOf } from './test-kit.ts';

beforeAll(setupActionFixture);

async function pending() {
  const s = await makeHelpSession({ staffRole: 'door', templateIds: [tpl] });
  const answerer = await s.device('scan');
  await s.bind(answerer, 'manager');
  const { request } = await body<{ request: Req }>(
    await raise(s.first.headers, { kind: 'help', topic: 'scanner_help' }),
  );
  return { s, answerer, request };
}

describe('2-minute freshness on a Shared device', () => {
  it.each(['approved', 'denied'] as const)(
    '%s needs a PIN from the last 2 minutes',
    async (outcome) => {
      const { answerer, request } = await pending();
      kit.clock.advance(121_000);
      const res = await resolve(answerer.headers, request.id, outcome, request.version);
      expect(res.status).toBe(401);
      expect(await code(res)).toBe('REACH_CONFIRM_REQUIRED');
    },
  );

  it('is not refused within 2 minutes', async () => {
    const { answerer, request } = await pending();
    kit.clock.advance(119_000);
    const res = await resolve(answerer.headers, request.id, 'denied', request.version);
    expect(res.status).not.toBe(401);
  });

  it('handled and Let in from Problems need none', async () => {
    const { s, answerer, request } = await pending();
    kit.clock.advance(10 * 60_000);
    const handled = await resolve(answerer.headers, request.id, 'handled', request.version);
    expect(handled.status).not.toBe(401);
    await run(kit.env.DB, 'UPDATE scanners SET staff_confirmed_at = NULL WHERE id = ?', [
      s.first.id,
    ]);
    const pass = await kit.scanPass(tpl, {});
    expect((await out(await act(s.first.headers, codeOf(pass)))).kind).toBe('ok');
  });
});

describe('a Personal device without a PIN from the last 2 minutes', () => {
  it('a Manager signed in by PIN alone is asked for the PIN before approve or deny', async () => {
    for (const outcome of ['approved', 'denied'] as const) {
      const { answerer, request } = await pending();
      await run(
        kit.env.DB,
        "UPDATE scanners SET ownership = 'personal', staff_pin_kind = 'door', staff_confirmed_at = NULL WHERE id = ?",
        [answerer.id],
      );
      const res = await resolve(answerer.headers, request.id, outcome, request.version);
      expect(res.status).toBe(401);
      expect(await code(res)).toBe('REACH_CONFIRM_REQUIRED');
    }
  });

  it.each(SCAN_REACH_FRESH_ACTIONS)(
    '%s needs a recent PIN, a plain Personal device does not',
    (action) => {
      const now = 10_000_000;
      const ctx = {
        clock: { now: () => now },
        log: { info: () => undefined },
      } as unknown as ServiceContext;
      const actorOn = (over: Record<string, unknown>) =>
        ({
          orgId: 'o',
          staff: { id: 's' },
          scanner: {
            ownership: 'personal',
            staffVia: 'pin',
            staffConfirmedAt: now - 3_600_000,
            ...over,
          },
        }) as unknown as ScanActor;
      expect(() => requireFreshReach(ctx, actorOn({ staffVia: 'link' }), action)).toThrow(
        expect.objectContaining({ code: 'REACH_CONFIRM_REQUIRED' }),
      );
      expect(() =>
        requireFreshReach(
          ctx,
          actorOn({ staffVia: 'link', staffConfirmedAt: now - 60_000 }),
          action,
        ),
      ).not.toThrow();
      expect(() => requireFreshReach(ctx, actorOn({}), action)).not.toThrow();
    },
  );
});
