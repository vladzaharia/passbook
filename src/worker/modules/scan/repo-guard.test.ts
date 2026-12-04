import { beforeAll, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { guardStatementsSql, readGuard } from './repo-guard.ts';
import {
  CHECK_IN,
  kit,
  sessionWithDevice,
  setupScanningAuthorityFixture,
} from './scanning-authority-test-fixtures.ts';

let ids: { session: string; free: string; eventId: string; templateId: string };

beforeAll(async () => {
  await setupScanningAuthorityFixture();
  const templateId = await kit.scanTemplate('Guard batch', { actions: [CHECK_IN] });
  const event = await kit.event({ templateIds: [templateId] });
  await sessionWithDevice({ eventId: event.id }, 'phone');
  await kit.scanner({ templateIds: [templateId] });
  const [session] = await all<{ id: string }>(
    kit.env.DB,
    'SELECT scanner_id AS id FROM scanning_devices ORDER BY scanner_id DESC LIMIT 1',
  );
  const [free] = await all<{ id: string }>(
    kit.env.DB,
    'SELECT id FROM scanners WHERE id NOT IN (SELECT scanner_id FROM scanning_devices) ORDER BY id DESC LIMIT 1',
  );
  if (!session || !free) throw new Error('Missing scanners.');
  ids = { session: session.id, free: free.id, eventId: event.id, templateId };
});

describe('guard batch (workerd D1)', () => {
  it('reads a session device, its session, device row and the session event in one batch', async () => {
    const reads = await readGuard(kit.env.DB, 'id', ids.session);
    expect(reads?.scanner.id).toBe(ids.session);
    expect(reads?.orgActive).toBe(true);
    expect(reads?.session?.org_id).toBe(kit.org.id);
    expect(reads?.device?.scanner_id).toBe(ids.session);
    expect(reads?.events.get(ids.eventId)?.config_epoch).toBeTypeOf('number');
    expect(reads?.eventTemplates.get(ids.eventId)?.map((t) => t.live_template_id)).toEqual([
      ids.templateId,
    ]);
  });

  it('reads a device without a session: its own templates, no session rows', async () => {
    const reads = await readGuard(kit.env.DB, 'id', ids.free);
    expect(reads?.session).toBeNull();
    expect(reads?.device).toBeNull();
    expect(reads?.scannerTemplates.map((t) => t.live_template_id)).toEqual([ids.templateId]);
  });

  it('is one batch of 8 statements', () => {
    expect(guardStatementsSql('id')).toHaveLength(8);
  });

  it('is null for an unknown token prefix', async () => {
    expect(await readGuard(kit.env.DB, 'token_prefix', 'zzzzzzzz')).toBeNull();
  });

  // workerd caps expression depth at 100 (design: workerd-sql-limit). Wrapping a statement in N
  // scalar subqueries adds a fixed cost per level, so the deepest N it survives, against the deepest
  // N a bare `SELECT 1` survives, gives the levels the statement itself uses.
  it('keeps every statement at least 60 levels under the depth cap', async () => {
    const survives = async (sql: string, levels: number) => {
      let wrapped = `SELECT count(*) FROM (${sql})`;
      for (let level = 0; level < levels; level++) wrapped = `SELECT (${wrapped})`;
      return kit.env.DB.prepare(wrapped)
        .bind(ids.session)
        .first()
        .then(
          () => true,
          (error: unknown) => {
            if (String(error).includes('Expression tree is too large')) return false;
            throw error;
          },
        );
    };
    const deepest = async (sql: string) => {
      let level = 0;
      while (await survives(sql, level + 1)) level++;
      return level;
    };
    const base = await deepest('SELECT 1 WHERE ?1 IS NOT NULL');
    const perLevel = 100 / (base + 1);
    const depths: number[] = [];
    for (const sql of guardStatementsSql('id')) {
      expect(sql).not.toMatch(/\bWITH\b/);
      depths.push(Math.ceil((base - (await deepest(sql))) * perLevel));
    }
    // Measured at G1: 8, 31, 0, 0, 0, 31, 31, 8 (to the nearest step of 100 / (base + 1)).
    expect(Math.max(...depths), `depths ${depths.join(', ')}`).toBeLessThanOrEqual(40);
  });
});
