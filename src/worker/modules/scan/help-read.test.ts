import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import {
  body,
  code,
  kit,
  makeHelpSession,
  type Req,
  raise,
  raised,
  setupActionFixture,
} from './help-raise-test-fixtures.ts';

beforeAll(setupActionFixture);

const get = (h: Record<string, string>, path: string) => kit.get(h, path);

describe('who reads help requests', () => {
  it('a device reads its own request with nobody signed in', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const mine = await raised(s.first.headers);
    await run(kit.env.DB, 'UPDATE scanners SET staff_id = NULL, staff_since = NULL WHERE id = ?', [
      s.first.id,
    ]);
    expect((await get(s.first.headers, `/help/${mine.id}`)).status).toBe(200);
    const list = await body<{ items: Req[] }>(await get(s.first.headers, '/help?mine=1'));
    expect(list.items.map((i) => i.id)).toEqual([mine.id]);
  });

  it('a Door binding cannot read another device request, a Desk can', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const other = await raised(s.first.headers);
    const door = await s.device('scan');
    await s.bind(door, 'door');
    expect(await code(await get(door.headers, `/help/${other.id}`))).toBe('HELP_ROLE');
    expect(await code(await get(door.headers, '/help?open=1'))).toBe('HELP_ROLE');
    const desk = await s.device('scan');
    await s.bind(desk, 'desk');
    expect((await get(desk.headers, `/help/${other.id}`)).status).toBe(200);
    expect((await get(desk.headers, '/help?open=1')).status).toBe(200);
  });

  it('an unsigned device cannot read the session list or another request', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const other = await raised(s.first.headers);
    const bare = await s.device('scan');
    expect(await code(await get(bare.headers, `/help/${other.id}`))).toBe('STAFF_NOT_BOUND');
    expect(await code(await get(bare.headers, '/help'))).toBe('STAFF_NOT_BOUND');
    expect((await get(bare.headers, '/help?mine=1')).status).toBe(200);
  });
});

describe('polling and the idle lock', () => {
  it('a help read does not push the idle lock back, a write does', async () => {
    const s = await makeHelpSession({ staffRole: 'desk' });
    const mine = await raised(s.first.headers);
    const seen = async () =>
      (
        await first<{ staff_seen_at: number }>(
          kit.env.DB,
          'SELECT staff_seen_at FROM scanners WHERE id = ?',
          [s.first.id],
        )
      )?.staff_seen_at;
    const stamp = kit.clock.now() - 5 * 60_000;
    await run(kit.env.DB, 'UPDATE scanners SET staff_seen_at = ? WHERE id = ?', [
      stamp,
      s.first.id,
    ]);
    expect((await get(s.first.headers, `/help/${mine.id}`)).status).toBe(200);
    expect((await get(s.first.headers, '/help?mine=1')).status).toBe(200);
    expect(await seen()).toBe(stamp);
    await raise(s.first.headers);
    expect(await seen()).toBeGreaterThan(stamp);
  });
});
