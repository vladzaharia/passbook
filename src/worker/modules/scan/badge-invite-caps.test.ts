import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { type Bo7Kit, bo7Kit } from './badge-bo7-fixtures.ts';

const DAY = 86_400_000;
let t: Bo7Kit;
let badge: { id: string; passId: string };

beforeEach(async () => {
  t = await bo7Kit();
  const linked = await t.k.link();
  badge = { id: linked.body.id, passId: linked.passId };
});
afterEach(() => {
  vi.restoreAllMocks();
});

const invite = (id = badge.id, mode: 'live' | 'test' = 'live') =>
  t.asSession(mode, 'POST', `badges/${id}/invite`);
const counters = () =>
  all<{ key: string; count: number }>(
    t.db,
    "SELECT key, count FROM counters WHERE key LIKE 'scan:binvite:' || ? || ':%'",
    [t.orgId],
  );
const inviteAudits = async () =>
  (
    await all(
      t.db,
      "SELECT id FROM audit_log WHERE action = 'scan_staff.badge_invite' AND org_id = ?",
      [t.orgId],
    )
  ).length;

describe('invite cap', () => {
  it('allows three a day and refuses the fourth with 429 and a retry-after', async () => {
    for (let i = 0; i < 3; i += 1) expect((await invite()).status).toBe(200);
    const fourth = await invite();
    expect(fourth.status).toBe(429);
    expect(Number(fourth.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await inviteAudits()).toBe(3);
    expect((await counters()).map((c) => c.count)).toEqual([3]);
  });

  it('cannot be passed by concurrent invites', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => invite()));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(3);
    expect(statuses.filter((s) => s === 429)).toHaveLength(5);
    expect(await inviteAudits()).toBe(3);
    expect((await counters()).map((c) => c.count)).toEqual([3]);
  });

  it('counts each badge on its own', async () => {
    const other = await t.k.link();
    for (let i = 0; i < 3; i += 1) expect((await invite()).status).toBe(200);
    expect((await invite()).status).toBe(429);
    expect((await invite(other.body.id)).status).toBe(200);
  });

  it('starts again on a new day', async () => {
    for (let i = 0; i < 3; i += 1) await invite();
    expect((await invite()).status).toBe(429);
    t.k.b.kit.clock.advance(DAY);
    expect((await invite()).status).toBe(200);
  });
});

describe('invite count given back', () => {
  /** Fails the first write batch that follows the counter bump. */
  function failWrite(error: Error) {
    const real = t.db.batch.bind(t.db);
    let failed = false;
    vi.spyOn(t.db, 'batch').mockImplementation(async (statements) => {
      const bumped = await all(
        t.db,
        "SELECT 1 FROM counters WHERE key LIKE 'scan:binvite:%' AND instr(key, ?) > 0",
        [badge.id],
      );
      if (!failed && bumped.length > 0) {
        failed = true;
        throw error;
      }
      return real(statements);
    });
  }

  it('returns it after a refusal raised before the write', async () => {
    failWrite(new ConflictError('x', 'SCAN_STAFF_CHANGED'));
    expect((await invite()).status).toBe(409);
    expect((await counters()).map((c) => c.count)).toEqual([0]);
    expect(await inviteAudits()).toBe(0);
  });

  it('keeps it after an unknown failure, which may follow the write', async () => {
    failWrite(new Error('boom'));
    expect((await invite()).status).toBe(500);
    expect((await counters()).map((c) => c.count)).toEqual([1]);
  });

  it('never takes a count for a ready badge or an unknown one', async () => {
    await t.k.setPin('FRAGMENT-a');
    await t.googleSave(badge.passId);
    expect((await invite()).status).toBe(409);
    expect((await invite('missing')).status).toBe(404);
    expect(await counters()).toEqual([]);
  });
});
