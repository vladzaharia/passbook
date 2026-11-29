import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { syncOrgUsage } from '../usage/usage-daily.ts';
import { reserveRun } from './reserve.ts';

let kit: Kit;
const db = () => kit.env.DB;

beforeAll(async () => {
  kit = await setupKit();
});

async function org() {
  const o = await makeOrg(kit.fx, { preset: 'standard' });
  await syncOrgUsage(kit.ctx, o.id);
  return o.id;
}

const reserve = (orgId: string, userId: string, threadId: string) =>
  reserveRun(kit.ctx, {
    orgId,
    userId,
    kind: 'modify',
    thread: { id: threadId, targetKind: 'new', targetId: null },
  });

const close = (runId: string) =>
  run(db(), "UPDATE ai_runs SET status = 'done' WHERE id = ?", [runId]);

describe('reservation threads', () => {
  it('refuses a thread of another org or another creator, and writes no run', async () => {
    const [a, b] = [await org(), await org()];
    const thread = kit.fx.ids.id();
    const first = await reserve(a, 'user-1', thread);
    await close(first.runId);
    await expect(reserve(b, 'user-1', thread)).rejects.toMatchObject({
      code: 'AI_THREAD_NOT_FOUND',
    });
    await expect(reserve(a, 'user-2', thread)).rejects.toMatchObject({
      code: 'AI_THREAD_NOT_FOUND',
    });
    expect(await all(db(), 'SELECT id FROM ai_runs WHERE thread_id = ?', [thread])).toHaveLength(1);
    await expect(reserve(a, 'user-1', thread)).resolves.toMatchObject({ threadId: thread });
  });
});
