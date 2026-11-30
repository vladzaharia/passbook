import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { act, kit, out, tpl } from './act-test-fixtures.ts';
import {
  body,
  code,
  makeHelpSession,
  type Req,
  raise,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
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
