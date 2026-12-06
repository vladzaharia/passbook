import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { type kioskSettings, pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { kit, setupActionFixture, tpl } from '../scan/act-test-fixtures.ts';
import { lobbyHours } from './repo-staff-kit-lobby.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const WEEK = (span: string) => ({ mon: [span] });
type Over = Parameters<typeof kioskSettings>[0];

/** A session with no devices yet. */
async function session() {
  const id = kit.fx.ids.id();
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
     VALUES (?,?,'live','Lobby hours','active','{}','{}','UTC',1,1)`,
    [id, kit.org.id],
  );
  return id;
}

async function lobby(
  sessionId: string,
  kiosk: Over,
  o: { created?: number; revoked?: boolean } = {},
) {
  if (o.created !== undefined) kit.clock.set(TEST_NOW + o.created);
  const s = await pairKiosk(kit, tpl, kiosk, { revoked: o.revoked ?? false });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [sessionId, s.id],
  );
  return s;
}

describe('lobbyHours', () => {
  it('is null when the session has no paired Lobby', async () => {
    expect(await lobbyHours(kit.env.DB, kit.org.id, 'live', await session())).toBeNull();
  });

  it('prefers the staffed hours, then the hours, and carries the unstaffed text and name', async () => {
    const sid = await session();
    await lobby(sid, {
      hours: WEEK('06:00-22:00'),
      staffedHours: WEEK('09:00-17:00'),
      help: { unstaffedText: 'Back at nine.' },
    } as Over);
    const got = await lobbyHours(kit.env.DB, kit.org.id, 'live', sid);
    expect(JSON.parse(got?.hours ?? 'null')).toEqual(WEEK('09:00-17:00'));
    expect(got?.unstaffedText).toBe('Back at nine.');
    expect(got?.name).toMatch(/\S/);

    const sid2 = await session();
    await lobby(sid2, { hours: WEEK('06:00-22:00'), staffedHours: null });
    expect(
      JSON.parse((await lobbyHours(kit.env.DB, kit.org.id, 'live', sid2))?.hours ?? 'null'),
    ).toEqual(WEEK('06:00-22:00'));
  });

  it('has no hours of its own when the Lobby takes the session hours', async () => {
    const sid = await session();
    await lobby(sid, { hours: null, staffedHours: null });
    const got = await lobbyHours(kit.env.DB, kit.org.id, 'live', sid);
    expect(got?.hours).toBeNull();
    expect(got?.name).toBeNull();
  });

  it('uses the newest Lobby and skips a revoked one', async () => {
    const sid = await session();
    await lobby(sid, { staffedHours: WEEK('01:00-02:00') }, { created: 100 });
    await lobby(sid, { staffedHours: WEEK('03:00-04:00') }, { created: 300 });
    await lobby(sid, { staffedHours: WEEK('05:00-06:00') }, { created: 200 });
    await lobby(sid, { staffedHours: WEEK('07:00-08:00') }, { created: 900, revoked: true });
    const got = await lobbyHours(kit.env.DB, kit.org.id, 'live', sid);
    expect(JSON.parse(got?.hours ?? 'null')).toEqual(WEEK('03:00-04:00'));
  });

  it('reads only its own org and mode', async () => {
    const sid = await session();
    await lobby(sid, { staffedHours: WEEK('03:00-04:00') });
    expect(await lobbyHours(kit.env.DB, 'other-org', 'live', sid)).toBeNull();
    expect(await lobbyHours(kit.env.DB, kit.org.id, 'test', sid)).toBeNull();
  });
});
