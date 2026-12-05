import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { hardDelete, kit, scopedCount } from './repo-scan-retention-proof-setup-test-fixtures.ts';
import { auditFrom, errors, fresh, setupAudit } from './retention-audit-test-fixtures.ts';

beforeAll(setupAudit);
beforeEach(() => errors.mockClear());

/** One admission whose pass is gone: its proof is what the door counts read, through a retained gate. */
async function retained() {
  const { after, made } = await fresh(1);
  const s = made[0];
  if (!s) throw new Error('no scan');
  await hardDelete(s.pass);
  expect(await scopedCount(kit.org.id, s.event.id)).toBe(1);
  expect((await auditFrom(after)).ok).toBe(true);
  return { after, s };
}

const move = (oldPassId: string, newPassId: string) =>
  run(
    kit.env.DB,
    `INSERT INTO pass_moves (id, op_id, org_id, mode, from_identity_id, to_identity_id, old_pass_id, new_pass_id,
       created_at, updated_at) VALUES (?, 'op', ?, 'live', 'a', 'b', ?, ?, ?, ?)`,
    [`move-${oldPassId}`, kit.org.id, oldPassId, newPassId, kit.clock.now(), kit.clock.now()],
  );

describe('a counted admission', () => {
  it('reports a hidden scan again once its row is rewritten, not before', async () => {
    const { after, s } = await retained();
    await run(kit.env.DB, 'INSERT INTO scan_quarantine_exclusions (scan_id) VALUES (?)', [
      s.scanId,
    ]);
    expect((await auditFrom(after)).ok).toBe(false);
    expect((await auditFrom(after)).ok).toBe(true);
    await run(kit.env.DB, "UPDATE scans SET reason = 'rewritten' WHERE id = ?", [s.scanId]);
    expect((await auditFrom(after)).ok).toBe(false);
  });

  it('reports a quarantine row written on a passless scan', async () => {
    const { after, s } = await retained();
    await run(kit.env.DB, 'INSERT INTO scan_quarantine_exclusions (scan_id) VALUES (?)', [
      s.scanId,
    ]);
    expect(await scopedCount(kit.org.id, s.event.id)).toBe(0);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.hidden).toBe(1);
  });

  it('reports a quarantine row and an exclusion written together on a passless scan', async () => {
    const { after, s } = await retained();
    await run(kit.env.DB, 'INSERT INTO scan_quarantine_exclusions (scan_id) VALUES (?)', [
      s.scanId,
    ]);
    await run(kit.env.DB, 'UPDATE scan_retention_proofs SET excluded = 1 WHERE scan_id = ?', [
      s.scanId,
    ]);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.hidden).toBe(1);
  });

  it('reports an occupancy latch on a retained proof', async () => {
    const { after, s } = await retained();
    await run(
      kit.env.DB,
      'UPDATE scan_retention_proofs SET occupancy_invalidated = 1 WHERE scan_id = ?',
      [s.scanId],
    );
    expect(await scopedCount(kit.org.id, s.event.id)).toBe(0);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.hidden).toBe(1);
  });

  it('reports an occupancy latch written before the pass is gone, which keeps the scan out of the gates', async () => {
    const { after, made } = await fresh(1);
    const s = made[0];
    if (!s) throw new Error('no scan');
    await run(
      kit.env.DB,
      'UPDATE scan_retention_proofs SET occupancy_invalidated = 1 WHERE scan_id = ?',
      [s.scanId],
    );
    await hardDelete(s.pass);
    expect(await scopedCount(kit.org.id, s.event.id)).toBe(0);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.hidden).toBe(1);
  });
});

describe('a pass move', () => {
  it('explains the latch on a scan of the moved pass', async () => {
    const { after, made } = await fresh(1);
    const s = made[0];
    if (!s) throw new Error('no scan');
    await run(kit.env.DB, "UPDATE scans SET reason = 'moved' WHERE id = ?", [s.scanId]);
    await move(s.pass.id, `${s.pass.id}-new`);
    const { tally, ok } = await auditFrom(after);
    expect(tally.hidden).toBe(0);
    expect(ok).toBe(true);
  });

  it('does not explain a latch on a scan of another pass', async () => {
    const { after, made } = await fresh(2);
    const [a, b] = made;
    if (!a || !b) throw new Error('no scans');
    await run(kit.env.DB, "UPDATE scans SET reason = 'moved' WHERE id = ?", [a.scanId]);
    await move(b.pass.id, `${b.pass.id}-new`);
    const { tally, ok } = await auditFrom(after);
    expect(ok).toBe(false);
    expect(tally.hidden).toBe(1);
  });
});
