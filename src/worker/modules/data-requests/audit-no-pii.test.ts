import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { setupTenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';
import { runErase } from './jobs.ts';

describe('data request audit rows', () => {
  let post: (path: string, body: unknown) => Promise<Response>;
  let tpl: string;
  beforeAll(async () => {
    await setupActionFixture();
    tpl = await accessTemplate(ACCESS);
    const fake = await setupTenantTestAuth(kit);
    const app = createApp({ stores: fake.stores, clock: kit.clock });
    post = (path, body) =>
      Promise.resolve(
        app.request(
          `${ORIGIN}/api/v1${path}?orgId=${kit.org.id}`,
          {
            method: 'POST',
            headers: { ...fake.admin(), 'content-type': 'application/json' },
            body: JSON.stringify(body),
          },
          kit.env,
        ),
      );
  });

  it('hold ids, counts and reasons, never the email or the note', async () => {
    const who = 'audit-pii-subject@example.test';
    await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: who });
    const made = (await (
      await post('/data-requests', {
        kind: 'erasure',
        contactEmail: who,
        verifiedBy: 'contract',
        note: 'secret-note-text',
      })
    ).json()) as { id: string; rowVersion: number };
    await post(`/data-requests/${made.id}/approve`, { rowVersion: made.rowVersion });
    const rows = await kit.env.DB.prepare(
      `SELECT action, target_id, detail FROM audit_log WHERE action LIKE 'data_request.%' AND target_id = ?`,
    )
      .bind(made.id)
      .all<{ action: string; target_id: string; detail: string }>();
    expect(rows.results.map((r) => r.action).sort()).toEqual([
      'data_request.approve',
      'data_request.create',
    ]);
    const text = JSON.stringify(rows.results);
    expect(text).not.toContain(who);
    expect(text).not.toContain('audit-pii-subject');
    expect(text).not.toContain('secret-note-text');
  });

  it('stay free of the email and the note through hold, done, decline, extend and withdraw', async () => {
    const note = 'second-secret-note';
    const mk = async (who: string, kind: 'erasure' | 'export') => {
      await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: who });
      return (await (
        await post('/data-requests', {
          kind,
          contactEmail: who,
          verifiedBy: 'contract',
          note,
        })
      ).json()) as { id: string; rowVersion: number };
    };
    const a = 'audit-run-subject@example.test';
    const b = 'audit-decline-subject@example.test';
    const c = 'audit-extend-subject@example.test';
    const d = 'audit-withdraw-subject@example.test';
    const run = await mk(a, 'erasure');
    await post(`/data-requests/${run.id}/approve`, { rowVersion: run.rowVersion });
    await runErase(jobCtxOf(kit), run.id);
    const dec = await mk(b, 'export');
    await post(`/data-requests/${dec.id}/decline`, {
      reason: 'other',
      message: 'no',
      rowVersion: dec.rowVersion,
    });
    const ext = await mk(c, 'export');
    await post(`/data-requests/${ext.id}/extend`, { message: 'more', rowVersion: ext.rowVersion });
    const wd = await mk(d, 'export');
    await post(`/data-requests/${wd.id}/withdraw`, { rowVersion: wd.rowVersion });
    const rows = await kit.env.DB.prepare(
      "SELECT action, detail, target_id FROM audit_log WHERE action LIKE 'data_request.%'",
    ).all<{ action: string; detail: string; target_id: string }>();
    const ours = rows.results.filter((r) => [run.id, dec.id, ext.id, wd.id].includes(r.target_id));
    const actions = new Set(ours.map((r) => r.action));
    for (const x of ['done', 'decline', 'extend', 'withdraw'])
      expect(actions.has(`data_request.${x}`)).toBe(true);
    const text = JSON.stringify(ours);
    for (const x of [
      'audit-run-subject',
      'audit-decline-subject',
      'audit-extend-subject',
      'audit-withdraw-subject',
      note,
    ])
      expect(text).not.toContain(x);
  });
});
