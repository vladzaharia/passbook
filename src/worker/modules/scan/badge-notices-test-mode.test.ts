import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { JobOf } from '../../jobs/types.ts';
import { all } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { openBody } from '../sandbox/captured-body.ts';
import { HOLDER, noticeScene } from './badge-notices-fixtures.ts';
import { handleBadgeNoticeTest } from './staff-badge-notice-job.ts';

let h: TestHarness;
let jobs: JobOf<'badge.notice_test'>[];
beforeEach(async () => {
  h = await harness();
  jobs = [];
  h.env.JOBS = {
    send: async (job: JobOf<'badge.notice_test'>) => void jobs.push(job),
  } as unknown as AppEnv['JOBS'];
});
afterEach(() => h.restore());

type Captured = { id: string; org_id: string; recipient: string; subject: string; html: string };

/** Runs the queued notice jobs, then the mail they queued, as the queue would. */
async function drain(orgId: string): Promise<Captured[]> {
  const ctx = () => createJobContext(h.env, 'test', { clock: h.clock });
  for (const job of jobs.splice(0)) await handleBadgeNoticeTest(job, ctx());
  const rows = await all<{ id: string }>(
    h.env.DB,
    "SELECT id FROM outbox WHERE org_id = ? AND kind = 'email'",
    [orgId],
  );
  for (const { id } of rows) await handleEmailSend({ kind: 'email.send', outboxId: id }, ctx());
  return all<Captured>(
    h.env.DB,
    'SELECT id, org_id, recipient, subject, html FROM captured_emails WHERE org_id = ?',
    [orgId],
  );
}

describe('Test badge notices', () => {
  it('link: no real mail, and the invite and the admin notice land in the test inbox', async () => {
    const n = await noticeScene(h);
    const linked = await n.link('test');
    expect(linked.res.status).toBe(201);
    expect(jobs.length).toBeGreaterThan(0);
    expect(n.mail).toEqual([]);
    const captured = await drain(n.s.org.id);
    expect(captured.map((c) => c.recipient).sort()).toEqual([n.adminEmail, HOLDER].sort());
    expect(n.mail).toEqual([]);
  });

  it('link: the captured copies are sealed under the org and open to the notice text', async () => {
    const n = await noticeScene(h);
    await n.link('test');
    const captured = await drain(n.s.org.id);
    expect(captured.length).toBeGreaterThan(0);
    for (const c of captured) {
      expect(c.org_id).toBe(n.s.org.id);
      const body = await openBody(h.env, c.id, c.org_id, c.html);
      expect(body).toContain('Acme');
    }
  });

  it('resend invite: only the holder is filed, and nothing is mailed', async () => {
    const n = await noticeScene(h);
    const linked = await n.link('test');
    await drain(n.s.org.id);
    const before = await all(h.env.DB, 'SELECT id FROM captured_emails WHERE org_id = ?', [
      n.s.org.id,
    ]);
    const res = await n.adminCall('test', 'POST', `badges/${linked.body.id}/invite`);
    expect(res.status).toBeLessThan(300);
    expect(jobs.length).toBeGreaterThan(0);
    const after = await drain(n.s.org.id);
    const added = after.slice(before.length);
    expect(added.map((c) => c.recipient)).toEqual([HOLDER]);
    expect(n.mail).toEqual([]);
  });

  it('unlink: the holder and the admin are filed in the test inbox, nobody is mailed', async () => {
    const n = await noticeScene(h);
    const linked = await n.link('test');
    await drain(n.s.org.id);
    const before = (
      await all(h.env.DB, 'SELECT id FROM captured_emails WHERE org_id = ?', [n.s.org.id])
    ).length;
    const res = await n.adminCall('test', 'DELETE', `badges/${linked.body.id}`);
    expect(res.status).toBeLessThan(300);
    const added = (await drain(n.s.org.id)).slice(before);
    expect(added.map((c) => c.recipient).sort()).toEqual([n.adminEmail, HOLDER].sort());
    expect(n.mail).toEqual([]);
  });

  it('Not me on a Test badge: audited, and nobody is mailed or filed', async () => {
    const n = await noticeScene(h);
    const linked = await n.link('test');
    await drain(n.s.org.id);
    const before = (
      await all(h.env.DB, 'SELECT id FROM captured_emails WHERE org_id = ?', [n.s.org.id])
    ).length;
    n.mail.length = 0;
    const res = await h.call(`/api/v1/me/badges/${n.s.staff.id}/not-me`, {
      method: 'POST',
      headers: {
        ...n.s.session.headers,
        'x-passbook-mode': 'test',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ badgeId: linked.body.id }),
    });
    expect(res.status).toBeLessThan(300);
    const audits = await all<{ action: string }>(
      h.env.DB,
      "SELECT action FROM audit_log WHERE org_id = ? AND action LIKE '%not_me%'",
      [n.s.org.id],
    );
    expect(audits.length).toBeGreaterThan(0);
    expect(jobs).toEqual([]);
    expect((await drain(n.s.org.id)).length).toBe(before);
    expect(n.mail).toEqual([]);
  });
});
