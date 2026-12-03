import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { all, first } from '../../platform/db.ts';
import { sweepHelp } from './help-expire.ts';
import { beforeRun } from './help-race-test-fixtures.ts';
import {
  body,
  call,
  claim,
  code,
  kit,
  makeHelpSession,
  type Req,
  raise,
  raised,
  resolve,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';
import { APPROVALS_PER_HOUR } from './help-resolve.ts';
import { RACE_HELP_TRANSITION } from './race-tags.ts';

beforeAll(setupActionFixture);

const get = (h: Record<string, string>, id: string) => kit.get(h, `/help/${id}`);

/** A requester, a desk answerer in the same session. */
async function pair() {
  const s = await makeHelpSession({ staffRole: 'door' });
  const answerer = await s.device('scan');
  const desk = await s.bind(answerer, 'desk');
  const r = await raised(s.first.headers);
  return { s, answerer, desk, r };
}

describe('claim and release', () => {
  it('claims, releases, and claims again', async () => {
    const { answerer, r } = await pair();
    const c = await body<Req>(await claim(answerer.headers, r.id, r.version));
    expect(c.state).toBe('claimed');
    const rel = await body<Req>(await call(answerer.headers, r.id, 'release'));
    expect(rel.state).toBe('open');
    expect((await claim(answerer.headers, r.id, rel.version)).status).toBe(200);
  });

  it('two takers: one wins, the other gets HELP_TAKEN (second claim lands between read and write)', async () => {
    const { s, answerer, r } = await pair();
    const second = await s.device('scan');
    await s.bind(second, 'desk');
    let rival: Response | undefined;
    const { result, fired } = await beforeRun(
      kit.env,
      RACE_HELP_TRANSITION,
      async () => {
        rival = await claim(second.headers, r.id, r.version);
      },
      () => claim(answerer.headers, r.id, r.version),
    );
    expect(fired).toBe(true);
    expect(rival?.status).toBe(200);
    expect(result.status).toBe(409);
    expect(await code(result)).toBe('HELP_TAKEN');
    const row = await first<{ claimed_by_scanner_id: string }>(
      kit.env.DB,
      'SELECT claimed_by_scanner_id FROM scan_help_requests WHERE id=?',
      [r.id],
    );
    expect(row?.claimed_by_scanner_id).toBe(second.id);
  });

  it('refuses the requester claiming its own request', async () => {
    const { s, r } = await pair();
    expect(await code(await claim(s.first.headers, r.id, r.version))).toBe('HELP_SELF');
  });

  it('refuses a person claiming their own request from another device', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const r = await raised(s.first.headers);
    const other = await s.device('scan');
    await kit.env.DB.prepare(
      'UPDATE scanners SET staff_id=?, staff_since=?, staff_auth_epoch=(SELECT auth_epoch FROM scan_staff WHERE id=?), staff_seen_at=? WHERE id=?',
    )
      .bind(s.staff.id, kit.clock.now(), s.staff.id, kit.clock.now(), other.id)
      .run();
    expect(await code(await claim(other.headers, r.id, r.version))).toBe('HELP_SELF');
  });

  it('a Door cannot claim a desk request', async () => {
    const s = await makeHelpSession();
    const r = await raised(s.first.headers);
    const d = await s.device('scan');
    await s.bind(d, 'door');
    expect(await code(await claim(d.headers, r.id, r.version))).toBe('HELP_ROLE');
  });

  it('release by another responder is HELP_NOT_YOURS', async () => {
    const { s, answerer, r } = await pair();
    await claim(answerer.headers, r.id, r.version);
    const other = await s.device('scan');
    await s.bind(other, 'desk');
    expect(await code(await call(other.headers, r.id, 'release'))).toBe('HELP_NOT_YOURS');
  });
});

describe('resolve and every illegal transition', () => {
  it('handled by a desk is final', async () => {
    const { answerer, r } = await pair();
    const res = await body<Req>(await resolve(answerer.headers, r.id, 'handled', r.version));
    expect(res.state).toBe('handled');
  });

  it('a help request cannot be approved or denied', async () => {
    const { answerer, r } = await pair();
    expect((await resolve(answerer.headers, r.id, 'approved', r.version)).status).toBe(409);
    expect((await resolve(answerer.headers, r.id, 'denied', r.version)).status).toBe(409);
  });

  it('a stale version is HELP_STALE', async () => {
    const { answerer, r } = await pair();
    expect(await code(await resolve(answerer.headers, r.id, 'handled', r.version + 7))).toBe(
      'HELP_STALE',
    );
  });

  it('another responder cannot resolve a claimed request', async () => {
    const { s, answerer, r } = await pair();
    const c = await body<Req>(await claim(answerer.headers, r.id, r.version));
    const other = await s.device('scan');
    await s.bind(other, 'manager');
    expect(await code(await resolve(other.headers, r.id, 'handled', c.version))).toBe('HELP_TAKEN');
  });

  it.each(['handled', 'cancelled'] as const)('nothing moves a %s request', async (end) => {
    const { s, answerer } = await pair();
    const r = await raised(s.first.headers);
    const done =
      end === 'handled'
        ? await body<Req>(await resolve(answerer.headers, r.id, 'handled', r.version))
        : await body<Req>(await call(s.first.headers, r.id, 'cancel'));
    expect(done.state).toBe(end);
    for (const res of [
      await claim(answerer.headers, r.id, done.version),
      await resolve(answerer.headers, r.id, 'denied', done.version),
    ])
      expect(res.status).toBe(409);
    if (end === 'handled') expect((await call(s.first.headers, r.id, 'cancel')).status).toBe(409);
  });

  it('repeating the same decision returns the row', async () => {
    const { answerer, r } = await pair();
    const a = await body<Req>(await resolve(answerer.headers, r.id, 'handled', r.version));
    const b = await body<Req>(await resolve(answerer.headers, r.id, 'handled', r.version));
    expect(b.version).toBe(a.version);
  });

  it('cancel by the requester is idempotent; another device gets HELP_NOT_YOURS', async () => {
    const { s, answerer, r } = await pair();
    expect(await code(await call(answerer.headers, r.id, 'cancel'))).toBe('HELP_NOT_YOURS');
    expect((await call(s.first.headers, r.id, 'cancel')).status).toBe(200);
    expect((await call(s.first.headers, r.id, 'cancel')).status).toBe(200);
  });
});

describe('expiry', () => {
  it('lazily expires on read', async () => {
    const { s, answerer, r } = await pair();
    kit.clock.set(kit.clock.now() + 6 * 60_000);
    const d = await body<{ request: Req }>(await get(answerer.headers, r.id));
    expect(d.request.state).toBe('expired');
    expect((await claim(answerer.headers, r.id, r.version)).status).toBe(410);
    expect(s.sessionId).toBeTruthy();
  });

  it('the sweep expires lapsed rows and escalates unclaimed ones', async () => {
    const { s, r } = await pair();
    const old = await raised(s.first.headers);
    kit.clock.set(kit.clock.now() + 50_000);
    await sweepHelp(kit.ctx);
    const level = await first<{ level: string; state: string }>(
      kit.env.DB,
      'SELECT level, state FROM scan_help_requests WHERE id=?',
      [old.id],
    );
    expect(level).toMatchObject({ level: 'escalated', state: 'open' });
    kit.clock.set(kit.clock.now() + 6 * 60_000);
    await sweepHelp(kit.ctx);
    const rows = await all<{ state: string; resolved_by: string }>(
      kit.env.DB,
      'SELECT state, resolved_by FROM scan_help_requests WHERE id IN (?, ?)',
      [old.id, r.id],
    );
    expect(rows.every((x) => x.state === 'expired' && x.resolved_by === 'auto')).toBe(true);
  });
});

describe('isolation', () => {
  it('another org gets 404 for the id', async () => {
    const { r } = await pair();
    const other = await makeOrg(kit.fx);
    const t = await makeHelpSession({ orgId: other.id, staffRole: 'manager' });
    expect((await get(t.first.headers, r.id)).status).toBe(404);
    expect((await claim(t.first.headers, r.id, r.version)).status).toBe(404);
  });

  it('a Test request is invisible to Live devices and the reverse', async () => {
    const live = await pair();
    const test = await makeHelpSession({ mode: 'test', staffRole: 'manager' });
    const tr = await raised(test.first.headers);
    expect((await get(live.answerer.headers, tr.id)).status).toBe(404);
    expect((await get(test.first.headers, live.r.id)).status).toBe(404);
  });

  it('another session of the same org is 404', async () => {
    const { r } = await pair();
    const t = await makeHelpSession({ staffRole: 'manager' });
    expect((await get(t.first.headers, r.id)).status).toBe(404);
  });
});

describe('limits and caps', () => {
  it('a kiosk holds one open request and pauses after a cancel', async () => {
    const s = await makeHelpSession();
    const k = await s.device('kiosk');
    const a = await raised(k.headers, { topic: 'kiosk_help' });
    expect(await code(await raise(k.headers, { topic: 'kiosk_help' }))).toBe('HELP_LIMIT');
    await call(k.headers, a.id, 'cancel');
    expect(await code(await raise(k.headers, { topic: 'kiosk_help' }))).toBe('HELP_LIMIT');
    kit.clock.set(kit.clock.now() + 31_000);
    expect((await raise(k.headers, { topic: 'kiosk_help' })).status).toBe(200);
  });

  it('a staff device holds three open requests', async () => {
    const s = await makeHelpSession();
    for (let i = 0; i < 3; i++) await raised(s.first.headers);
    expect(await code(await raise(s.first.headers))).toBe('HELP_LIMIT');
  });

  it('a kiosk reads only its own request', async () => {
    const s = await makeHelpSession();
    const k = await s.device('kiosk');
    const mine = await raised(k.headers, { topic: 'kiosk_help' });
    const other = await raised(s.first.headers);
    expect((await get(k.headers, mine.id)).status).toBe(200);
    expect(await code(await get(k.headers, other.id))).toBe('HELP_RESPONDER_DEVICE');
    // The kiosk allowlist has no list route: the gate refuses it before the handler.
    expect(await code(await kit.get(k.headers, '/help'))).toBe('KIOSK_NOT_ALLOWED');
  });

  it('caps one approver per hour', () => {
    expect(APPROVALS_PER_HOUR).toBe(60);
  });
});
