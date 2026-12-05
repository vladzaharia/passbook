import { beforeEach, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { ORG_KIND, registerTestKinds } from './operations-test-fixtures.ts';
import { progressOf } from './progress.ts';
import { markCancelStmt, withAudit } from './repo-write.ts';
import { startOperation } from './start.ts';

let kit: Kit;
beforeEach(async () => {
  kit = await setupKit();
  registerTestKinds();
});

async function runningOp() {
  const op = await startOperation(kit.ctx, {
    kind: ORG_KIND.kind,
    org: { orgId: kit.org.id, mode: 'live' },
    actor: { type: 'user', id: 'u1' },
    subject: { k: kit.ctx.ids.id() },
  });
  await progressOf(kit.ctx, op.id, 1).step('a').done();
  return op.id;
}
const entry = (id: string) => ({
  orgId: kit.org.id,
  actorType: 'user' as const,
  actorId: 'u1',
  action: 'operation.cancelled',
  targetType: 'operation',
  targetId: id,
});
const rows = async (id: string) =>
  (
    await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'operation.cancelled' AND target_id = ?",
      [id],
    )
  )?.n;

describe('withAudit', () => {
  it('writes exactly one audit row for the change that won, none for the one that lost', async () => {
    const id = await runningOp();
    const now = kit.clock.now();
    expect(await withAudit(kit.ctx, markCancelStmt(kit.env.DB, id, 1, now), entry(id))).toBe(true);
    expect(await rows(id)).toBe(1);
    expect(await withAudit(kit.ctx, markCancelStmt(kit.env.DB, id, 1, now), entry(id))).toBe(false);
    expect(await rows(id)).toBe(1);
  });
});
