/// <reference types="vite/client" />

import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import requestLog from '../migrations/0159_request_log.sql?raw';
import { all, run } from '../src/worker/platform/db.ts';

type Migration = { name: string; queries: string[] };
const migration = (env as unknown as { TEST_MIGRATIONS: Migration[] }).TEST_MIGRATIONS.find((m) =>
  m.name.endsWith(`${NUMBER}_status_incident_updates.sql`),
);

const old = requestLog
  .split('\n')
  .filter((line) => !line.startsWith('--'))
  .join('\n')
  .split(/;\s*(?:\n|$)/)
  .map((s) => s.trim())
  .filter((s) => /^CREATE (TABLE status_incidents|INDEX status_incidents_started)/.test(s));

const NUMBER = '0520';

describe(`${NUMBER} incident notes migration`, () => {
  it('turns each old note into a note with its first update, and a resolved one into a closed note', async () => {
    if (!migration) throw new Error('The migration is missing.');
    // The test database is already migrated: bring the old shape back, with rows, as production has it.
    for (const t of [
      'status_notice_dismissals',
      'status_incident_orgs',
      'status_incident_updates',
      'status_incidents',
    ])
      await run(env.DB, `DROP TABLE ${t}`);
    for (const sql of old) await run(env.DB, sql);
    await run(
      env.DB,
      `INSERT INTO status_incidents (id, title, note, component, impact, started_at, resolved_at) VALUES
       ('open1', 'Slow push', 'Pushes are late.', 'apple_push', 'degraded', 1000, NULL),
       ('done1', 'Email down', 'Email failed.', 'email', 'outage', 2000, 5000)`,
    );

    for (const query of migration.queries) await env.DB.prepare(query).run();

    const notes = await all<Record<string, unknown>>(
      env.DB,
      'SELECT id, audience, status, impact, updated_at, resolved_at, started_at, withdrawn_at FROM status_incidents ORDER BY id',
    );
    expect(notes).toEqual([
      {
        id: 'done1',
        audience: 'all',
        status: 'resolved',
        impact: 'outage',
        updated_at: 5000,
        resolved_at: 5000,
        started_at: 2000,
        withdrawn_at: null,
      },
      {
        id: 'open1',
        audience: 'all',
        status: 'investigating',
        impact: 'degraded',
        updated_at: 1000,
        resolved_at: null,
        started_at: 1000,
        withdrawn_at: null,
      },
    ]);
    const updates = await all<Record<string, unknown>>(
      env.DB,
      'SELECT id, incident_id, status, impact, body, posted_at FROM status_incident_updates ORDER BY id',
    );
    expect(updates.map((u) => [u.id, u.status, u.body, u.posted_at])).toEqual([
      ['done1-1', 'investigating', 'Email failed.', 2000],
      ['done1-2', 'resolved', 'Resolved.', 5000],
      ['open1-1', 'investigating', 'Pushes are late.', 1000],
    ]);
    const objects = await all<{ name: string }>(
      env.DB,
      "SELECT name FROM sqlite_master WHERE name LIKE 'status_incident%' OR name LIKE 'status_notice%' ORDER BY name",
    );
    expect(objects.map((o) => o.name)).toEqual(
      expect.arrayContaining([
        'status_incident_updates_apply',
        'status_incident_updates_guard',
        'status_incident_orgs',
        'status_notice_dismissals',
      ]),
    );
    expect(objects.map((o) => o.name)).not.toContain('status_incident_seed');
  });
});
