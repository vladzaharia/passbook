import { beforeAll, describe, expect, it } from 'vitest';
import { first, run, type SqlValue } from '../../platform/db.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { kit } from '../scan/act-test-fixtures.ts';
import { code } from '../scan/help-raise-test-fixtures.ts';
import { withdrawGrant } from '../scan/repo-help-transition.ts';
import { key } from '../scan/test-kit.ts';
import { held, raiseAdmit, scanAs, setupAdmit } from './admit-test-fixtures.ts';

beforeAll(setupAdmit);

describe('kiosk_admit bounds', () => {
  it('names only the latest scan of the kiosk, not an older refused one', async () => {
    const h = await held();
    kit.clock.advance(1_000);
    await scanAs(h.k.headers, h.pass, key());
    const res = await raiseAdmit(h.k.headers, h.scanId);
    expect(res.status).toBe(409);
    expect(await code(res)).toBe('HELP_NOT_NEEDED');
  });

  it('keeps who approved and when after the requester withdraws the grant', async () => {
    const h = await held();
    await h.approve();
    const before = await first<{ decided_at: number; resolved_by: string | null }>(
      kit.env.DB,
      'SELECT decided_at, resolved_by FROM scan_help_requests WHERE id = ?',
      [h.id],
    );
    kit.clock.advance(5_000);
    const res = await kit.post(h.k.headers, `/help/${h.id}/cancel`, {});
    expect(res.status, await res.clone().text()).toBe(200);
    const after = await first<{ state: string; decided_at: number; resolved_by: string | null }>(
      kit.env.DB,
      'SELECT state, decided_at, resolved_by FROM scan_help_requests WHERE id = ?',
      [h.id],
    );
    expect(after).toMatchObject({ state: 'cancelled', ...before });
    const audit = await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'scan.help.withdrawn' AND target_id = ?",
      [h.id],
    );
    expect(audit?.n).toBe(1);
  });

  it('a withdrawn grant starts the 30 s cooldown from the withdrawal, not from the approval', async () => {
    const h = await held();
    await h.approve();
    kit.clock.advance(40_000);
    const row = () =>
      first<{ decided_at: number; withdrawn_at: number | null }>(
        kit.env.DB,
        'SELECT decided_at, withdrawn_at FROM scan_help_requests WHERE id = ?',
        [h.id],
      );
    const decidedAt = (await row())?.decided_at;
    expect((await kit.post(h.k.headers, `/help/${h.id}/cancel`, {})).status).toBe(200);
    expect(await row()).toEqual({ decided_at: decidedAt, withdrawn_at: kit.clock.now() });
    kit.clock.advance(5_000);
    expect(await code(await raiseAdmit(h.k.headers, h.scanId))).toBe('HELP_LIMIT');
    kit.clock.advance(26_000);
    expect((await raiseAdmit(h.k.headers, h.scanId)).status).toBe(200);
  });

  it('the cooldown runs from the latest withdrawal even when another cancel was decided later than the approval', async () => {
    const h = await held();
    await h.approve();
    kit.clock.advance(40_000);
    expect((await kit.post(h.k.headers, `/help/${h.id}/cancel`, {})).status).toBe(200);
    const w = kit.clock.now();
    await run(kit.env.DB, 'UPDATE scan_help_requests SET decided_at = 0 WHERE id = ?', [h.id]);
    const cols = (await kit.env.DB.prepare('PRAGMA table_info(scan_help_requests)').all()).results
      .map((r) => String(r.name))
      .filter((c) => c !== 'id');
    await run(
      kit.env.DB,
      `INSERT INTO scan_help_requests (id, ${cols.join(', ')})
       SELECT 'other-cancel', ${cols.map((c) => (c === 'decided_at' ? '?' : c === 'withdrawn_at' ? 'NULL' : c === 'idempotency_key' ? "'other-key'" : c)).join(', ')}
       FROM scan_help_requests WHERE id = ?`,
      [w - 40_000, h.id],
    );
    kit.clock.advance(5_000);
    expect(await code(await raiseAdmit(h.k.headers, h.scanId))).toBe('HELP_LIMIT');
  });

  it('two withdrawals racing on one version write one audit row', async () => {
    const h = await held();
    await h.approve();
    const row = await first<{ org_id: string; mode: 'live' | 'test'; version: number }>(
      kit.env.DB,
      'SELECT org_id, mode, version FROM scan_help_requests WHERE id = ?',
      [h.id],
    );
    const at = {
      orgId: row?.org_id ?? '',
      mode: row?.mode ?? 'live',
      id: h.id,
      from: ['approved' as const],
      version: row?.version ?? 0,
      now: null,
    };
    const audit = (applied: { sql: string; params: SqlValue[] }) =>
      auditStmtWhere(
        kit.env.DB,
        jobCtxOf(kit),
        {
          orgId: at.orgId,
          actorType: 'system',
          actorId: null,
          action: 'scan.help.withdrawn',
          targetType: 'scan_help_request',
          targetId: h.id,
          detail: {},
        },
        applied.sql,
        applied.params,
      );
    const results = await Promise.all([
      withdrawGrant(kit.env.DB, at, kit.clock.now(), audit),
      withdrawGrant(kit.env.DB, at, kit.clock.now(), audit),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const n = await first<{ n: number }>(
      kit.env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'scan.help.withdrawn' AND target_id = ?",
      [h.id],
    );
    expect(n?.n).toBe(1);
  });

  it('the remote approval needs a Manager when the kiosk override role is Manager', async () => {
    const needs = async (id: string) =>
      (
        await first<{ needs: string }>(
          kit.env.DB,
          'SELECT needs FROM scan_help_requests WHERE id = ?',
          [id],
        )
      )?.needs;
    const plain = await held({}, 'desk');
    const strict = await held({ kioskOverrideRole: 'manager' }, 'desk');
    expect(await needs(plain.id)).toBe('desk');
    expect(await needs(strict.id)).toBe('manager');
  });

  it('caps how often one kiosk raises an admit request in the window', async () => {
    const h = await held();
    let id = h.id;
    for (let i = 0; i < 4; i += 1) {
      expect((await kit.post(h.k.headers, `/help/${id}/cancel`, {})).status).toBe(200);
      kit.clock.advance(31_000);
      const res = await raiseAdmit(h.k.headers, h.scanId);
      expect(res.status, await res.clone().text()).toBe(200);
      id = ((await res.json()) as { id: string }).id;
    }
    expect((await kit.post(h.k.headers, `/help/${id}/cancel`, {})).status).toBe(200);
    kit.clock.advance(31_000);
    const over = await raiseAdmit(h.k.headers, h.scanId);
    expect(await code(over)).toBe('HELP_LIMIT');
  });
});
