import { beforeAll, describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

describe('the session tombstone trigger', () => {
  it('lets a user delete clear created_by', async () => {
    const { kit } = fixture;
    const db = kit.env.DB;
    const user = await makeUser(kit.fx, { id: 'sa1-tomb-user' });
    const now = kit.clock.now();
    await db
      .prepare(
        `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at, created_by, deleted_at)
         VALUES ('sa1-tomb2', ?, 'live', 'Tomb', 'ended', '{}', 'UTC', ?, ?, ?, ?)`,
      )
      .bind(kit.org.id, now, now, user.id, now)
      .run();
    await db.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
    const row = await db
      .prepare("SELECT created_by, name FROM scanning_sessions WHERE id = 'sa1-tomb2'")
      .first<{ created_by: string | null; name: string }>();
    expect(row).toEqual({ created_by: null, name: 'Tomb' });
  });

  it('refuses a rename that rides on a created_by clear', async () => {
    const { kit } = fixture;
    const db = kit.env.DB;
    const user = await makeUser(kit.fx, { id: 'sa1-tomb-user2' });
    const now = kit.clock.now();
    await db
      .prepare(
        `INSERT INTO scanning_sessions (id, org_id, mode, name, status, settings, time_zone, created_at, updated_at, created_by, deleted_at)
         VALUES ('sa1-tomb3', ?, 'live', 'Tomb', 'ended', '{}', 'UTC', ?, ?, ?, ?)`,
      )
      .bind(kit.org.id, now, now, user.id, now)
      .run();
    await db.prepare('PRAGMA foreign_keys = OFF').run();
    await db.prepare('DELETE FROM users WHERE id = ?').bind(user.id).run();
    await db.prepare('PRAGMA foreign_keys = ON').run();
    await expect(
      db
        .prepare(
          "UPDATE scanning_sessions SET name = 'x', created_by = NULL WHERE id = 'sa1-tomb3'",
        )
        .run(),
    ).rejects.toThrow(/deleted/);
  });
});
