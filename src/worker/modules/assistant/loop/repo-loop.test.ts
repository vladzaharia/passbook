import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../../platform/db.ts';
import { type ToolKit, toolKit } from '../tools/tools-test-fixtures.ts';
import { writePhase } from './repo-loop.ts';

let t: ToolKit;
beforeAll(async () => {
  t = await toolKit();
});

describe('tenant-scoped loop queries', () => {
  it('writes a phase only for the run in its own org', async () => {
    const s = await t.start();
    const db = t.kit.env.DB;
    const read = () =>
      first<{ phase: string | null }>(db, 'SELECT phase FROM ai_runs WHERE id = ?', [
        s.scope.runId,
      ]);
    await writePhase(db, t.kit.other.id, s.scope.runId, 'checking', null, null, 1);
    expect((await read())?.phase).toBeNull();
    await writePhase(db, s.scope.orgId, s.scope.runId, 'checking', null, null, 1);
    expect((await read())?.phase).toBe('checking');
  });
});
