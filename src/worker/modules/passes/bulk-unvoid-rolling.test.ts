import { beforeAll, describe, expect, it } from 'vitest';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { bulkPassAction } from './bulk-actions.ts';
import { setupVoidKit } from './connection-void-test-fixtures.ts';
import { getPass } from './repo-read-pass.ts';
import { dueApple } from './repo-rolling-refresh.ts';
import { startRolling } from './rolling-test-fixtures.ts';

let v: Awaited<ReturnType<typeof setupVoidKit>>;
beforeAll(async () => {
  v = await setupVoidKit();
});

describe('bulk unvoid and rolling codes', () => {
  it('a rolling pass is refreshed again once restored', async () => {
    const c = await v.connection();
    const id = await v.connectionPass(c, 'roll');
    const pass = await getPass(v.kit.env.DB, id);
    if (!pass) throw new Error('pass missing');
    await startRolling(v.kit, pass);
    const due = async () =>
      (await dueApple(v.kit.env.DB, v.kit.ctx.clock.now(), 1000)).some((d) => d.passId === id);
    expect(await due()).toBe(true);
    await v.markMissing(id, 'void');
    expect(await due()).toBe(false);
    const scope = { orgId: v.kit.org.id, mode: 'live' as const, principal: 'session' as const };
    const person = { type: 'user', id: 'u1' } as const;
    await bulkPassAction(jobCtxOf(v.kit), person, { action: 'unvoid', ids: [id] }, scope);
    expect(await due()).toBe(true);
  });
});
