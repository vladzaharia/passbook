import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { dailyAssistantRetention } from './retention.ts';

const NOV15 = Date.UTC(2026, 10, 15, 20, 0, 0);
const HOUR = 3_600_000;
let kit: Kit;
const db = () => kit.env.DB;

beforeAll(async () => {
  kit = await setupKit();
});

beforeEach(async () => {
  for (const t of ['ai_images', 'ai_runs']) await run(db(), `DELETE FROM ${t}`);
  kit.clock.set(NOV15);
});

const seedRun = (id: string, endedAt: number | null) =>
  run(
    db(),
    `INSERT INTO ai_runs (id, org_id, thread_id, kind, status, reserved_credits, platform_month, started_at,
       ended_at, updated_at) VALUES (?, 'o', 't', 'create', ?, 6, '2026-11', 1, ?, 1)`,
    [id, endedAt ? 'done' : 'running', endedAt],
  );

async function seedImage(id: string, runId: string | null, createdAt = NOV15) {
  const key = `assistant-images/o/${id}.png`;
  await kit.env.BUCKET.put(key, new Uint8Array([1]));
  await run(
    db(),
    `INSERT INTO ai_images (id, org_id, owner, run_id, r2_key, width, height, size, created_at)
     VALUES (?, 'o', 'user:u', ?, ?, 1, 1, 1, ?)`,
    [id, runId, key, createdAt],
  );
  return key;
}

const ids = async () =>
  (await all<{ id: string }>(db(), 'SELECT id FROM ai_images ORDER BY id')).map((r) => r.id);

describe('assistant image retention', () => {
  it('purges the rows and objects of an ended run and keeps a live run and a fresh upload', async () => {
    await seedRun('done', NOV15 - HOUR);
    await seedRun('live', null);
    const gone = await seedImage('a-done', 'done');
    const kept = await seedImage('b-live', 'live');
    const fresh = await seedImage('c-fresh', null, NOV15 - HOUR);
    const stale = await seedImage('d-stale', null, NOV15 - 25 * HOUR);
    const orphan = await seedImage('e-orphan', 'missing');
    await dailyAssistantRetention(kit.ctx);
    expect(await ids()).toEqual(['b-live', 'c-fresh']);
    for (const key of [gone, stale, orphan]) expect(await kit.env.BUCKET.get(key)).toBeNull();
    for (const key of [kept, fresh]) expect(await kit.env.BUCKET.get(key)).not.toBeNull();
  });

  it('deletes an object with no row once it is a day old', async () => {
    const key = 'assistant-images/o/orphan.png';
    await kit.env.BUCKET.put(key, new Uint8Array([1]));
    kit.clock.set(Date.now() + HOUR);
    await dailyAssistantRetention(kit.ctx);
    expect(await kit.env.BUCKET.get(key)).not.toBeNull();
    kit.clock.set(Date.now() + 2 * 24 * HOUR);
    await dailyAssistantRetention(kit.ctx);
    expect(await kit.env.BUCKET.get(key)).toBeNull();
  });

  it('stops at its batch bound and finishes on the next run', async () => {
    await seedRun('done', NOV15 - HOUR);
    await run(
      db(),
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1700)
       INSERT INTO ai_images (id, org_id, owner, run_id, r2_key, width, height, size, created_at)
       SELECT 'bulk-' || i, 'o', 'user:u', 'done', 'assistant-images/o/bulk-' || i || '.png', 1, 1, 1, ${NOV15}
       FROM n`,
    );
    await dailyAssistantRetention(kit.ctx);
    const left = await first<{ n: number }>(db(), 'SELECT COUNT(*) AS n FROM ai_images');
    expect(left?.n).toBe(100);
    await dailyAssistantRetention(kit.ctx);
    expect(await ids()).toEqual([]);
  });
});
