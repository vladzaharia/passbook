import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { grant } from './authority.ts';
import { setupGrant } from './authority-test-fixtures.ts';
import { first, run } from './db.ts';

const TABLE = 'status_incident_orgs';
const sources = import.meta.glob('../**/*.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const code = (fn: () => unknown): string | null => {
  try {
    fn();
  } catch (e) {
    return (e as { code: string }).code;
  }
  return null;
};

describe('status_incident_orgs is written by the platform only', () => {
  it('refuses a tenant grant that writes it, and leaves no row', async () => {
    const { s, route, member } = await setupGrant('incident-orgs');
    await run(
      env.DB,
      `INSERT INTO status_incidents (id, title, audience, status, impact, updated_at, started_at)
       VALUES ('inc-t', 't', 'orgs', 'investigating', 'notice', 1, 1)`,
    );
    const g = grant(route, { purpose: 'org_mode.scan.update', principal: member() });
    const refusals = [
      code(() => g.update(TABLE, { set: { org_id: s.org.id }, where: { incident_id: 'inc-t' } })),
      code(() => g.delete(TABLE, { where: { incident_id: 'inc-t' } })),
      code(() => g.insertSelect(TABLE, ['incident_id', 'org_id'], ['inc-t', s.org.id])),
      code(() => g.joined(TABLE, { where: { incident_id: 'inc-t' }, delete: true })),
    ];
    expect(refusals.every((c) => c !== null)).toBe(true);
    await g.commit();
    const n = await first<{ n: number }>(env.DB, `SELECT count(*) AS n FROM ${TABLE}`);
    expect(n?.n).toBe(0);
  });

  it('is written only by the status targets repo and the test fixture', () => {
    const write = new RegExp(
      `(?:INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO|UPDATE|DELETE\\s+FROM)\\s+${TABLE}\\b|['"\`]${TABLE}['"\`]\\s*[,)]`,
      'i',
    );
    const allowed = [
      '../modules/status/repo-targets.ts',
      '../modules/status/incident-test-fixtures.ts',
      './authority-incident-orgs.test.ts',
      './authority-bearing-tables.ts',
      '../modules/org-lifecycle/repo-plan.ts',
      '../modules/org-lifecycle/repo-export-excluded.ts',
    ];
    const found = Object.entries(sources)
      .filter(([file, text]) => !allowed.includes(file) && write.test(text))
      .map(([file]) => file);
    expect(found).toEqual([]);
  });
});
