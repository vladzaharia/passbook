import { describe, expect, it, vi } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { IncidentComponentSchema } from '../../../shared/contracts/status.ts';
import { run } from '../../platform/db.ts';
import {
  activityFixture,
  workspace,
} from '../scan/repo-session-activity-authority-test-fixtures.ts';
import { tripsFrom } from '../scan/trips-test-support.ts';
import { seedNote } from './incident-test-fixtures.ts';
import { scannerNoticesOf, scannerNoticesStmt } from './scanner-notices.ts';

const T0 = 1_800_000_000_000;
const IMPACTS = ['notice', 'degraded', 'outage'] as const;
/** D14, written out apart from the SQL: scanning always; the whole service or api only when serious. */
const affects = (component: string | null, impact: string) =>
  component === 'scanning' || ((component === null || component === 'api') && impact !== 'notice');

const log = { error: vi.fn() };
const clear = (db: D1Database) => run(db, 'DELETE FROM status_incidents');

type Session = { notices?: { id: string; title: string; body: string }[] };

describe('scannerNoticesStmt', () => {
  it('returns exactly the notes that affect scanning: 7 components x 3 impacts x 2 audiences', async () => {
    const f = await activityFixture({ role: 'manager' });
    const db = f.kit.env.DB;
    await clear(db);
    const orgA = f.kit.org.id;
    const orgB = (await makeOrg(f.kit.fx)).id;
    const components = [null, ...IncidentComponentSchema.options];
    let n = 0;
    for (const component of components)
      for (const impact of IMPACTS)
        for (const audience of ['all', 'orgs'] as const)
          for (const target of audience === 'all' ? [null] : [orgA, orgB]) {
            const id = `m${++n}`;
            await seedNote(db, {
              id,
              component,
              impact,
              audience,
              startedAt: T0,
              ...(target ? { orgIds: [target] } : {}),
            });
            const rows = scannerNoticesOf(
              log,
              orgA,
              (await scannerNoticesStmt(db, orgA).all()) ?? undefined,
            );
            const expected = affects(component, impact) && target !== orgB;
            expect(
              rows.map((r) => r.id),
              `${component} ${impact} ${audience} ${target === orgB ? 'other org' : ''}`,
            ).toEqual(expected ? [id] : []);
            await run(db, 'DELETE FROM status_incidents WHERE id = ?', [id]);
          }
    expect(n).toBe(8 * 3 * 3);
  });

  it('skips resolved and withdrawn notes, orders by impact, takes the latest body and three at most', async () => {
    const f = await activityFixture({ role: 'manager' });
    const db = f.kit.env.DB;
    await clear(db);
    const base = { component: 'scanning', startedAt: T0 };
    await seedNote(db, { ...base, id: 'done', resolvedAt: T0 + 1 });
    await seedNote(db, { ...base, id: 'gone', withdrawnAt: T0 + 1 });
    await seedNote(db, { ...base, id: 'low', impact: 'notice', startedAt: T0 + 5 });
    await seedNote(db, { ...base, id: 'mid', impact: 'degraded' });
    await seedNote(db, { ...base, id: 'top', impact: 'outage', body: 'first' });
    await seedNote(db, { ...base, id: 'extra', impact: 'degraded', startedAt: T0 + 9 });
    await run(
      db,
      `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at)
       VALUES ('top-u9', 'top', 'identified', 'outage', 'latest', ?)`,
      [T0 + 50],
    );
    const rows = scannerNoticesOf(
      log,
      f.kit.org.id,
      await scannerNoticesStmt(db, f.kit.org.id).all(),
    );
    expect(rows.map((r) => r.id)).toEqual(['top', 'extra', 'mid']);
    expect(rows[0]?.body).toBe('latest');
  });
});

describe('GET /scan/session notices', () => {
  const session = async (f: Awaited<ReturnType<typeof activityFixture>>, h = f.scanner.headers) => {
    const res = await f.request('/scan/session', h);
    expect(res.status).toBe(200);
    return (await res.json()) as Session;
  };

  it('carries scanning notices for a Door device, not another org, not other components', async () => {
    const f = await activityFixture({ role: 'manager' });
    const db = f.kit.env.DB;
    await clear(db);
    const other = (await makeOrg(f.kit.fx)).id;
    expect((await session(f)).notices).toBeUndefined();
    await seedNote(db, {
      id: 'door',
      title: 'Scanning slow',
      component: 'scanning',
      startedAt: T0,
    });
    await seedNote(db, { id: 'mail', component: 'email', impact: 'outage', startedAt: T0 });
    await seedNote(db, { id: 'push', component: 'apple_push', impact: 'outage', startedAt: T0 });
    await seedNote(db, {
      id: 'theirs',
      component: 'scanning',
      audience: 'orgs',
      orgIds: [other],
      startedAt: T0,
    });
    expect((await session(f)).notices?.map((x) => x.id)).toEqual(['door']);
  });

  it('reaches a monitor, and never a customer device or a kiosk', async () => {
    const f = await activityFixture({ role: 'manager' });
    await clear(f.kit.env.DB);
    await seedNote(f.kit.env.DB, { id: 'door', component: 'scanning', startedAt: T0 });
    for (const deviceRole of ['monitor', 'customer', 'kiosk'] as const) {
      const s = await f.kit.scanner({ deviceRole });
      await workspace(f.kit, s, null);
      const res = await f.request('/scan/session', s.headers);
      expect(await res.text().then((t) => t.includes('"notices"'))).toBe(deviceRole === 'monitor');
    }
  });

  it('adds no round trip: a session with a notice makes the same trips as one without', async () => {
    const f = await activityFixture({ role: 'manager' });
    await clear(f.kit.env.DB);
    const measure = async (expected: number) =>
      (
        await tripsFrom(f.kit.env, /AS authorized/, async () => {
          expect((await session(f)).notices ?? []).toHaveLength(expected);
        })
      ).trips;
    await measure(0); // The first session of a fixture pays one-time lookups.
    const without = await measure(0);
    await seedNote(f.kit.env.DB, { id: 'door', component: 'scanning', startedAt: T0 });
    expect(await measure(1)).toBe(without);
  });

  it('drops a row it cannot read and logs it with a code, never throwing', () => {
    log.error.mockClear();
    const good = {
      id: 'a',
      title: 't',
      body: 'b',
      status: 'identified',
      impact: 'degraded',
      updated_at: 5,
    };
    const rows = scannerNoticesOf(log, 'o1', {
      results: [{ ...good, id: 'x', status: 'future' }, good, { ...good, id: 'y', impact: null }],
    });
    expect(rows.map((r) => r.id)).toEqual(['a']);
    expect(log.error).toHaveBeenCalledTimes(2);
    expect(log.error).toHaveBeenCalledWith('scan.session_notice_unreadable', {
      orgId: 'o1',
      code: 'SCAN_NOTICE_UNREADABLE',
    });
  });
});
