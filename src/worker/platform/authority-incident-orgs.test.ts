import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { grant } from './authority.ts';
import { codeOf, count } from './authority-ext-fixtures.ts';
import { writePart } from './authority-include.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { run } from './db.ts';

const TABLE = 'status_incident_orgs';
const sources = import.meta.glob('../**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const NOTE = 'inc-t';

describe('status_incident_orgs is written by the platform only', () => {
  it('refuses each typed write through a member grant with its own code, and leaves no row', async () => {
    const { s, route, member } = await setupGrant('incident-orgs');
    await run(
      env.DB,
      `INSERT INTO status_incidents (id, title, audience, status, impact, updated_at, started_at)
       VALUES ('${NOTE}', 't', 'orgs', 'investigating', 'notice', 1, 1)`,
    );
    const g = grant(route, { purpose: 'org_mode.scan.update', principal: member() });
    expect([
      codeOf(() => g.update(TABLE, { set: { org_id: s.org.id }, where: { incident_id: NOTE } })),
      codeOf(() => g.delete(TABLE, { where: { incident_id: NOTE } })),
      codeOf(() => g.insertSelect(TABLE, ['incident_id', 'org_id'], [NOTE, s.org.id])),
      codeOf(() => g.joined(TABLE, { where: { incident_id: NOTE }, delete: true })),
    ]).toEqual([
      'GRANT_TABLE_NOT_ALLOWED',
      'GRANT_TABLE_NOT_ALLOWED',
      'GRANT_TABLE_NOT_ALLOWED',
      'GRANT_TABLE_NOT_ALLOWED',
    ]);
    await g.commit();
    expect(await count(`SELECT count(*) AS n FROM ${TABLE}`)).toBe(0);
  });

  it('refuses an include part tied to {org} that writes it', async () => {
    const { route, member } = await setupGrant('incident-orgs-part');
    const g = grant(route, {
      purpose: 'org_mode.scan.update',
      principal: member(),
      tables: [TABLE],
    });
    expect(
      codeOf(() =>
        g.include(
          writePart(
            `INSERT INTO ${TABLE} (incident_id, org_id, added_at) SELECT ?, {org}, 1 WHERE {grant}`,
            [NOTE],
          ),
        ),
      ),
    ).toBe('GRANT_UNGUARDED_TABLE');
  });

  it('is written only by the status targets repo, the test fixture and the registration files', () => {
    const name = `["'\`]?${TABLE}["'\`]?`;
    const write = new RegExp(
      [
        `(?:INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO|REPLACE\\s+INTO|UPDATE(?:\\s+OR\\s+\\w+)?|DELETE\\s+FROM)\\s+${name}`,
        `tables\\s*:\\s*\\[[^\\]]*['"\`]${TABLE}['"\`]`,
        `\\btable\\s*:\\s*['"\`]${TABLE}['"\`]`,
        `['"\`]${TABLE}['"\`]\\s*[,)]`,
      ].join('|'),
      'i',
    );
    const allowed = [
      '../modules/status/repo-targets.ts',
      '../modules/status/incident-test-fixtures.ts',
      '../modules/status/incidents-targets-race.test.ts',
      './authority-incident-orgs.test.ts',
      './authority-bearing-tables.ts',
      '../modules/org-lifecycle/repo-plan.ts',
      '../modules/org-lifecycle/repo-export-excluded.ts',
    ];
    const found = Object.entries(sources)
      .filter(([file, text]) => !allowed.includes(file) && write.test(text))
      .map(([file]) => file);
    expect(found).toEqual([]);
    for (const hit of [
      `REPLACE INTO ${TABLE} (a) VALUES (1)`,
      `INSERT INTO "${TABLE}" (a) VALUES (1)`,
      `grant(r, { tables: ['x', '${TABLE}'] })`,
      `{ table: '${TABLE}' }`,
      `UPDATE OR REPLACE ${TABLE} SET a = 1`,
    ])
      expect(write.test(hit), hit).toBe(true);
  });
});
