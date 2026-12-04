import { describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { setupKit } from '../passes/pass-test-fixtures.ts';
import { insertEventStmt, listEvents } from './repo.ts';
import { badgeSignInEventStmt } from './repo-badge-sign-in.ts';

async function seeded() {
  const kit = await setupKit();
  const pass = await kit.pass();
  const db = kit.env.DB;
  const signIn = (id: string, badgeId = 'b1') =>
    badgeSignInEventStmt(db, {
      id,
      orgId: pass.orgId,
      passId: pass.id,
      mode: pass.mode,
      badgeId,
      at: kit.clock.now(),
    });
  await run(
    db,
    `INSERT INTO webhook_endpoints (id, org_id, mode, url, event_types, api_version, created_at, updated_at)
     VALUES (?, ?, ?, 'https://hooks.example.test/in', '["pass.voided","badge_sign_in"]', '2026-01-01', ?, ?)`,
    [`${pass.id}-hook`, pass.orgId, pass.mode, kit.clock.now(), kit.clock.now()],
  );
  await db.batch([signIn(`${pass.id}-1`), signIn(`${pass.id}-2`), signIn(`${pass.id}-3`, 'b2')]);
  await db.batch([
    insertEventStmt(db, {
      id: `${pass.id}-void`,
      org_id: pass.orgId,
      pass_id: pass.id,
      mode: pass.mode,
      kind: 'pass.voided',
      device: null,
      actor_type: 'system',
      actor_id: null,
      data: '{}',
      at: kit.clock.now() + 1,
    }),
  ]);
  return { pass, db };
}

describe('badge_sign_in internal event', () => {
  it('is written once per link and holds ids only', async () => {
    const { pass, db } = await seeded();
    const rows = await all<{ data: string; actor_type: string }>(
      db,
      "SELECT data, actor_type FROM pass_events WHERE pass_id = ? AND kind = 'badge_sign_in' ORDER BY id",
      [pass.id],
    );
    expect(rows.map((r) => JSON.parse(r.data))).toEqual([{ badgeId: 'b1' }, { badgeId: 'b2' }]);
    expect(rows.every((r) => r.actor_type === 'system')).toBe(true);
  });

  it('is left out of the events API listing', async () => {
    const { pass, db } = await seeded();
    const kinds = (
      await listEvents(db, {
        passId: pass.id,
        fence: { orgId: pass.orgId, mode: pass.mode },
        limit: 50,
      })
    ).map((e) => e.kind);
    expect(kinds).toContain('pass.voided');
    expect(kinds).not.toContain('badge_sign_in');
  });

  it('never reaches the event feed or a webhook delivery', async () => {
    const { pass, db } = await seeded();
    const feed = await all<{ kind: string }>(db, 'SELECT kind FROM event_feed WHERE pass_id = ?', [
      pass.id,
    ]);
    expect(feed.map((f) => f.kind)).toContain('pass.voided');
    expect(feed.map((f) => f.kind)).not.toContain('badge_sign_in');
    const delivered = await all<{ kind: string }>(
      db,
      `SELECT f.kind FROM webhook_deliveries d JOIN event_feed f ON f.seq = d.event_seq
       WHERE f.pass_id = ?`,
      [pass.id],
    );
    // The endpoint is subscribed to both kinds: the ordinary event is delivered, the internal one is not.
    expect(delivered.map((d) => d.kind)).toEqual(['pass.voided']);
  });
});
