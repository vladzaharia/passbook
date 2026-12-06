import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeUser, setLimit } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { RACE_SESSION_PATCH } from './race-tags.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';
import { sweepSessionHours } from './session-hours-job.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const ARCHIVED = 'SCANNING_SESSION_ARCHIVED';
const sql = (q: string, ...p: (string | number | null)[]) =>
  fixture.kit.env.DB.prepare(q)
    .bind(...p)
    .run();
const one = <T>(q: string, ...p: (string | number | null)[]) =>
  fixture.kit.env.DB.prepare(q)
    .bind(...p)
    .first<T>();

async function ended(name: string) {
  const s = await fixture.parent(name);
  await fixture.call('PATCH', `/scanning-sessions/${s.id}`, { status: 'ended' });
  return s;
}
const archive = (id: string, headers?: Record<string, string>) =>
  fixture.call('POST', `/scanning-sessions/${id}/archive`, undefined, headers);
const seats = async () =>
  (
    await one<{ n: number }>(
      'SELECT COUNT(*) AS n FROM scanners WHERE org_id = ? AND revoked_at IS NULL',
      fixture.kit.org.id,
    )
  )?.n;

describe('every write on an archived session is fenced', () => {
  it('answers 409 on each non-GET route under /scanning-sessions/:id, and the table is complete', async () => {
    const { parent, device, call, fake } = fixture;
    const s = await parent('Inventory');
    const d = await device(s.id, 'Door');
    await call('PATCH', `/scanning-sessions/${s.id}`, { status: 'ended' });
    await archive(s.id);
    const base = `/scanning-sessions/${s.id}`;
    const kitRequest = {
      pieces: ['door_guide', 'pocket_cards', 'kiosk_card'],
      stations: { door: 1 },
      cards: {},
      setup: {
        roles: ['scanner'],
        preset: 'gym',
        modulesOn: [],
        modulesOff: [],
        houseRules: [],
        contacts: [],
        replacedRows: {},
        requirePractice: 'off',
      },
      paper: 'letter',
      cardStock: 'badge_insert',
      cover: 'panel',
      size: 'standard',
      motif: 'none',
    };
    const probes: Record<string, [string, unknown?]> = {
      'PATCH /api/v1/scanning-sessions/:id': [base, { name: 'x' }],
      'PUT /api/v1/scanning-sessions/:id/require-practice': [
        `${base}/require-practice`,
        { requirePractice: 'required' },
      ],
      'POST /api/v1/scanning-sessions/:id/hold': [`${base}/hold`, { action: 'clear' }],
      'POST /api/v1/scanning-sessions/:id/devices': [
        `${base}/devices`,
        { name: 'd', surface: 'phone' },
      ],
      'PATCH /api/v1/scanning-sessions/:id/devices/:deviceId': [
        `${base}/devices/${d.id}`,
        { name: 'x' },
      ],
      'POST /api/v1/scanning-sessions/:id/devices/:deviceId/type': [
        `${base}/devices/${d.id}/type`,
        { type: 'operator', revision: 1 },
      ],
      'POST /api/v1/scanning-sessions/:id/devices/type': [
        `${base}/devices/type`,
        { deviceIds: [d.id], type: 'operator' },
      ],
      'POST /api/v1/scanning-sessions/:id/devices/:deviceId/pause': [
        `${base}/devices/${d.id}/pause`,
      ],
      'POST /api/v1/scanning-sessions/:id/devices/:deviceId/resume': [
        `${base}/devices/${d.id}/resume`,
      ],
      'POST /api/v1/scanning-sessions/:id/devices/:deviceId/reload': [
        `${base}/devices/${d.id}/reload`,
      ],
      'POST /api/v1/scanning-sessions/:id/devices/:deviceId/nfc-reader/forget': [
        `${base}/devices/${d.id}/nfc-reader/forget`,
      ],
      'POST /api/v1/scanning-sessions/:id/devices/:deviceId/clear-pin-lock': [
        `${base}/devices/${d.id}/clear-pin-lock`,
      ],
      'PUT /api/v1/scanning-sessions/:id/devices/:deviceId/network': [
        `${base}/devices/${d.id}/network`,
        { cidrs: [] },
      ],
      'POST /api/v1/scanning-sessions/:id/staff-kit/door-guide': [
        `${base}/staff-kit/door-guide`,
        kitRequest,
      ],
      'PUT /api/v1/scanning-sessions/:id/training-setup': [
        `${base}/training-setup`,
        {
          setup: kitRequest.setup,
          controls: {
            pieces: kitRequest.pieces,
            stations: kitRequest.stations,
            cards: kitRequest.cards,
            paper: kitRequest.paper,
            cardStock: kitRequest.cardStock,
            cover: kitRequest.cover,
            size: kitRequest.size,
            motif: kitRequest.motif,
          },
        },
      ],
      'POST /api/v1/scanning-sessions/:id/staff-kit/pocket-cards': [
        `${base}/staff-kit/pocket-cards`,
        kitRequest,
      ],
      'POST /api/v1/scanning-sessions/:id/staff-kit/lobby-card': [
        `${base}/staff-kit/lobby-card`,
        kitRequest,
      ],
    };
    const app = createApp({ stores: fake.stores });
    const mounted = new Set(
      app.routes
        .filter(
          (r) =>
            r.method !== 'GET' &&
            r.method !== 'ALL' &&
            r.path.startsWith('/api/v1/scanning-sessions/:id/') &&
            !/\/(archive|restore)$/.test(r.path),
        )
        .map((r) => `${r.method} ${r.path}`)
        .concat(
          app.routes
            .filter((r) => r.method === 'PATCH' && r.path === '/api/v1/scanning-sessions/:id')
            .map((r) => `${r.method} ${r.path}`),
        ),
    );
    expect([...mounted].sort()).toEqual(Object.keys(probes).sort());
    for (const [key, [path, body]] of Object.entries(probes))
      await expectProblem(await call(key.split(' ')[0] ?? 'POST', path, body), 409, ARCHIVED);
  });

  it('refuses joining an archived session', async () => {
    const s = await ended('Join');
    await archive(s.id);
    const r = await fixture.call('POST', '/scanning-sessions/join', {
      sessionId: s.id,
      deviceKey: crypto.randomUUID(),
    });
    expect(r.status).toBe(409);
  });
});

describe('a write that read the session before it was archived', () => {
  /** An env whose first batch holding the tagged scanning_sessions UPDATE archives the session first, as a concurrent archive would. */
  function racing(id: string) {
    const real = fixture.kit.env.DB;
    const sqls = new WeakMap<object, string>();
    let fired = false;
    const db = new Proxy(real, {
      get(target, prop) {
        if (prop === 'prepare')
          return (q: string) => {
            const stmt = target.prepare(q);
            sqls.set(stmt, q);
            const bind = stmt.bind.bind(stmt);
            stmt.bind = (...values) => {
              const bound = bind(...values);
              sqls.set(bound, q);
              return bound;
            };
            return stmt;
          };
        if (prop === 'batch')
          return async (stmts: D1PreparedStatement[]) => {
            if (!fired && stmts.some((x) => (sqls.get(x) ?? '').includes(RACE_SESSION_PATCH))) {
              fired = true;
              await target
                .prepare('UPDATE scanning_sessions SET archived_at = ? WHERE id = ?')
                .bind(fixture.kit.clock.now(), id)
                .run();
            }
            return target.batch(stmts);
          };
        const v = Reflect.get(target, prop, target);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    }) as D1Database;
    return { ...fixture.kit.env, DB: db };
  }

  it('PATCH does not commit onto the archived row', async () => {
    const s = await ended('Race patch');
    const r = await fixture.call(
      'PATCH',
      `/scanning-sessions/${s.id}`,
      { name: 'Renamed' },
      undefined,
      racing(s.id),
    );
    await expectProblem(r, 409, 'SCANNING_SESSION_CHANGED');
    expect(
      (await one<{ name: string }>('SELECT name FROM scanning_sessions WHERE id = ?', s.id))?.name,
    ).toBe('Race patch');
  });

  it('a hold does not commit onto the archived row', async () => {
    const s = await ended('Race hold');
    const before = await one<{ updated_at: number }>(
      'SELECT updated_at FROM scanning_sessions WHERE id = ?',
      s.id,
    );
    const r = await fixture.call(
      'POST',
      `/scanning-sessions/${s.id}/hold`,
      { action: 'clear' },
      undefined,
      racing(s.id),
    );
    await expectProblem(r, 409, 'SCANNING_SESSION_CHANGED');
    expect(
      (
        await one<{ updated_at: number }>(
          'SELECT updated_at FROM scanning_sessions WHERE id = ?',
          s.id,
        )
      )?.updated_at,
    ).toBe(before?.updated_at);
  });
});

describe('a revoked device on an archived session stays revoked', () => {
  it('refuses pairing, pair-here and the database restore', async () => {
    const { parent, device, call } = fixture;
    const s = await parent('Revive');
    const d = await device(s.id, 'Door');
    await call('PATCH', `/scanning-sessions/${s.id}`, { status: 'ended' });
    await archive(s.id);
    for (const path of ['pairing', 'pair-here'])
      await expectProblem(
        await call('POST', `/scanners/${d.id}/${path}?restore=true`, {}),
        409,
        ARCHIVED,
      );
    await expect(sql('UPDATE scanners SET revoked_at = NULL WHERE id = ?', d.id)).rejects.toThrow(
      /archived/,
    );
    expect(
      (
        await one<{ revoked_at: number | null }>(
          'SELECT revoked_at FROM scanners WHERE id = ?',
          d.id,
        )
      )?.revoked_at,
    ).not.toBeNull();
  });
});

describe('seats and limits', () => {
  it('archiving frees the device seats, and restore works at the device limit and takes none', async () => {
    const { kit, parent, device, call } = fixture;
    const s = await parent('Seats');
    await device(s.id, 'A');
    await device(s.id, 'B');
    const held = (await seats()) ?? 0;
    await call('PATCH', `/scanning-sessions/${s.id}`, { status: 'ended' });
    expect((await archive(s.id)).status).toBe(200);
    const after = await seats();
    expect(after).toBe(held - 2);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.devices', after ?? 0);
    const r = await call('POST', `/scanning-sessions/${s.id}/restore`);
    expect(r.status, await r.clone().text()).toBe(200);
    expect(await seats()).toBe(after);
    await setLimit(kit.env.DB, kit.org.id, 'scanning.devices', null);
  });
});

describe('the hours cron', () => {
  it('leaves an archived session alone', async () => {
    const { kit, parent } = fixture;
    const s = await ended('Hours');
    await archive(s.id);
    await sql('UPDATE scanning_sessions SET hours_next_at = 1 WHERE id = ?', s.id);
    const before = await audits(s.id);
    await sweepSessionHours(createJobContext(kit.env, 'test', { clock: kit.clock }));
    expect(
      (
        await one<{ n: number | null }>(
          'SELECT hours_next_at AS n FROM scanning_sessions WHERE id = ?',
          s.id,
        )
      )?.n,
    ).toBe(1);
    expect(await audits(s.id)).toBe(before);
    void parent;
  });
});

async function audits(id: string) {
  return (
    (
      await one<{ n: number }>(
        "SELECT COUNT(*) AS n FROM audit_log WHERE target_id = ? AND action LIKE 'scanning.session_%' AND action NOT IN ('scanning.session_archive','scanning.session_restore')",
        id,
      )
    )?.n ?? 0
  );
}

describe('the session archive triggers', () => {
  it('a tombstone takes no update but lets a user delete clear created_by', async () => {
    const { kit } = fixture;
    const user = await makeUser(kit.fx, { id: 'sa1-creator' });
    const now = kit.clock.now();
    await sql(
      `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at, created_by, deleted_at)
       VALUES ('sa1-tomb', ?, 'live', 'Tomb', 'ended', '{}', 'UTC', ?, ?, ?, ?)`,
      kit.org.id,
      now,
      now,
      user.id,
      now,
    );
    await expect(
      sql("UPDATE scanning_sessions SET name = 'x' WHERE id = 'sa1-tomb'"),
    ).rejects.toThrow(/deleted/);
    await sql('DELETE FROM users WHERE id = ?', user.id);
    expect(
      (
        await one<{ created_by: string | null }>(
          "SELECT created_by FROM scanning_sessions WHERE id = 'sa1-tomb'",
        )
      )?.created_by,
    ).toBeNull();
  });

  it('archiving needs an ended session, a status change is refused after, and no device joins', async () => {
    const { parent, device, call, kit } = fixture;
    const s = await parent('Triggers');
    await expect(
      sql('UPDATE scanning_sessions SET archived_at = 5 WHERE id = ?', s.id),
    ).rejects.toThrow(/archived/);
    await call('PATCH', `/scanning-sessions/${s.id}`, { status: 'ended' });
    await archive(s.id);
    await expect(
      sql("UPDATE scanning_sessions SET status = 'active' WHERE id = ?", s.id),
    ).rejects.toThrow(/archived/);
    const live = await parent('Live');
    const d = await device(live.id, 'Mover');
    await expect(
      sql(
        `INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode) SELECT id, ?, org_id, mode FROM scanners WHERE id = ?`,
        s.id,
        d.id,
      ),
    ).rejects.toThrow(/archived/);
    void kit;
  });
});
