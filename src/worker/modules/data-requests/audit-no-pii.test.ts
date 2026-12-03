import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { setupTenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';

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
});
