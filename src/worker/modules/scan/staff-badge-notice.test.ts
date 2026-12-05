import { beforeAll, describe, expect, it } from 'vitest';
import type { JobOf } from '../../jobs/types.ts';
import { all } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { handleEmailSend } from '../delivery/jobs.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { openBody } from '../sandbox/captured-body.ts';
import { formatSetupCode } from './badge-setup.ts';
import { prepareSetup } from './badge-setup-issue.ts';
import { mailBadgeNotice } from './staff-badge-notice.ts';
import { handleBadgeNoticeTest } from './staff-badge-notice-job.ts';

const BADGE_PIN = '482913';
let rk: RetentionKit;
beforeAll(async () => {
  rk = await retentionKit();
});

/** An org with one admin, and a pass whose holder is a different person. */
async function scene(mode: 'live' | 'test' = 'live') {
  const { orgId, email: adminEmail } = await rk.org();
  const holderEmail = `holder-${rk.kit.fx.ids.token(6).toLowerCase()}@example.com`;
  const pass = await rk.kit.pass({ orgId, mode, holderEmail });
  return { orgId, adminEmail, holderEmail, passId: pass.id };
}
const base = { staffName: 'Sam Door', staffId: 'staff-1' };
const recipients = () => rk.mail.map((m) => m.to).sort();

describe('staff badge notices, Live', () => {
  it('mails invite to the holder only, linking Set up and carrying no code', async () => {
    const s = await scene();
    rk.mail.length = 0;
    // A real issued code: the mail must not hold it in any form.
    const issued = await prepareSetup(rk.kit.ctx, {
      orgId: s.orgId,
      badgeId: 'badge-9',
      staffId: base.staffId,
      issuedByUserId: null,
    });
    await mailBadgeNotice(rk.kit.ctx, {
      ...base,
      orgId: s.orgId,
      mode: 'live',
      kind: 'invite',
      passIds: [s.passId],
      badgeIds: { [s.passId]: 'badge-9' },
      admins: false,
    });
    expect(recipients()).toEqual([s.holderEmail]);
    const text = rk.mail[0]?.text ?? '';
    expect(text).toContain('/account/badges/setup?badge=badge-9');
    expect(issued.code.length).toBeGreaterThan(4);
    for (const secret of [issued.code, formatSetupCode(issued.code), BADGE_PIN])
      expect(text).not.toContain(secret);
    expect(rk.mail[0]?.subject).not.toContain(issued.code);
  });

  it('mails pin_reset to the holder and the admins, the holder with Set up', async () => {
    const s = await scene();
    rk.mail.length = 0;
    await mailBadgeNotice(rk.kit.ctx, {
      ...base,
      orgId: s.orgId,
      mode: 'live',
      kind: 'pin_reset',
      passIds: [s.passId],
      badgeIds: { [s.passId]: 'badge-9' },
    });
    expect(recipients()).toEqual([s.adminEmail, s.holderEmail].sort());
    const holder = rk.mail.find((m) => m.to === s.holderEmail);
    const admin = rk.mail.find((m) => m.to === s.adminEmail);
    expect(holder?.text).toContain('/account/badges/setup?badge=badge-9');
    expect(admin?.text).not.toContain('/account/badges/setup');
  });

  it('mails pin_not_me to the admins only, naming the badge and linking the panel', async () => {
    const s = await scene();
    rk.mail.length = 0;
    await mailBadgeNotice(rk.kit.ctx, {
      ...base,
      orgId: s.orgId,
      mode: 'live',
      kind: 'pin_not_me',
      passIds: [],
      aboutPassId: s.passId,
    });
    expect(recipients()).toEqual([s.adminEmail]);
    const text = rk.mail[0]?.text ?? '';
    expect(text).toContain('Sam Door');
    expect(text).toContain(`/admin/o/${s.orgId}/scanning?tab=staff&staffId=staff-1`);
    expect(text).not.toContain(BADGE_PIN);
  });

  it('mails Badge ready to the admins only', async () => {
    const s = await scene();
    rk.mail.length = 0;
    await mailBadgeNotice(rk.kit.ctx, {
      ...base,
      orgId: s.orgId,
      mode: 'live',
      kind: 'pin_set',
      passIds: [],
      aboutPassId: s.passId,
      ready: true,
    });
    expect(recipients()).toEqual([s.adminEmail]);
    expect(rk.mail[0]?.subject).toContain('Badge ready');
  });
});

describe('staff badge notices, Test', () => {
  const jobs: JobOf<'badge.notice_test'>[] = [];
  beforeAll(() => {
    rk.kit.env.JOBS = {
      send: async (job: JobOf<'badge.notice_test'>) => void jobs.push(job),
    } as unknown as AppEnv['JOBS'];
  });
  /** Runs the queued jobs, then the mail they queued, as the queue would. */
  async function drain(passId: string) {
    for (const job of jobs.splice(0)) await handleBadgeNoticeTest(job, jobCtxOf(rk.kit));
    const rows = await all<{ id: string }>(
      rk.kit.env.DB,
      "SELECT id FROM outbox WHERE pass_id = ? AND kind = 'email'",
      [passId],
    );
    for (const { id } of rows)
      await handleEmailSend({ kind: 'email.send', outboxId: id }, jobCtxOf(rk.kit));
    return rows.length;
  }
  const captures = (passId: string) =>
    all<{
      id: string;
      org_id: string;
      recipient: string;
      subject: string;
      html: string;
      text: string;
    }>(
      rk.kit.env.DB,
      'SELECT id, org_id, recipient, subject, html, text FROM captured_emails WHERE pass_id = ?',
      [passId],
    );

  it('captures every notice to the test inbox and sends nobody real mail', async () => {
    const s = await scene('test');
    rk.mail.length = 0;
    const issued = await prepareSetup(rk.kit.ctx, {
      orgId: s.orgId,
      badgeId: 'badge-9',
      staffId: base.staffId,
      issuedByUserId: null,
    });
    const common = { ...base, orgId: s.orgId, mode: 'test' as const };
    await mailBadgeNotice(rk.kit.ctx, {
      ...common,
      kind: 'invite',
      passIds: [s.passId],
      badgeIds: { [s.passId]: 'badge-9' },
      admins: false,
    });
    await mailBadgeNotice(rk.kit.ctx, {
      ...common,
      kind: 'pin_reset',
      passIds: [s.passId],
      badgeIds: { [s.passId]: 'badge-9' },
    });
    await mailBadgeNotice(rk.kit.ctx, {
      ...common,
      kind: 'pin_not_me',
      passIds: [],
      aboutPassId: s.passId,
    });
    await mailBadgeNotice(rk.kit.ctx, {
      ...common,
      kind: 'pin_set',
      passIds: [],
      aboutPassId: s.passId,
      ready: true,
    });
    expect(await drain(s.passId)).toBe(2);
    expect(rk.mail).toHaveLength(0);
    const rows = await captures(s.passId);
    expect(
      rows.map((r) => `${r.recipient}|${r.subject.replace(/ (in|for) .*$/, '')}`).sort(),
    ).toEqual(
      [
        `${s.holderEmail}|Set up your staff badge`,
        `${s.holderEmail}|Your badge PIN was reset`,
      ].sort(),
    );
    expect(rows.some((r) => r.recipient === s.adminEmail)).toBe(false);
    for (const row of rows) {
      const html = await openBody(rk.kit.env, row.id, row.org_id, row.html);
      const text = await openBody(rk.kit.env, row.id, row.org_id, row.text);
      for (const body of [html, text])
        for (const secret of [issued.code, formatSetupCode(issued.code), BADGE_PIN])
          expect(body).not.toContain(secret);
    }
  });

  it('queues nothing when the pass is Live', async () => {
    const s = await scene('live');
    await mailBadgeNotice(rk.kit.ctx, {
      ...base,
      orgId: s.orgId,
      mode: 'test',
      kind: 'pin_not_me',
      passIds: [],
      aboutPassId: s.passId,
    });
    expect(jobs).toEqual([]);
    expect(await drain(s.passId)).toBe(0);
    expect(await captures(s.passId)).toHaveLength(0);
  });

  it('files a replayed job once', async () => {
    const s = await scene('test');
    await mailBadgeNotice(rk.kit.ctx, {
      ...base,
      orgId: s.orgId,
      mode: 'test',
      kind: 'pin_reset',
      passIds: [s.passId],
      badgeIds: { [s.passId]: 'badge-9' },
      admins: false,
    });
    const [job] = jobs;
    expect(job?.notice.messageId).toBeTruthy();
    expect(JSON.stringify(job)).not.toContain(s.holderEmail);
    for (const again of [job, job]) if (again) await handleBadgeNoticeTest(again, jobCtxOf(rk.kit));
    jobs.length = 0;
    expect(await drain(s.passId)).toBe(1);
    expect(await captures(s.passId)).toHaveLength(1);
  });

  it('a Live badge never mails a Test pass holder', async () => {
    const s = await scene('test');
    rk.mail.length = 0;
    await mailBadgeNotice(rk.kit.ctx, {
      ...base,
      orgId: s.orgId,
      mode: 'live',
      kind: 'pin_reset',
      passIds: [s.passId],
      admins: false,
    });
    expect(rk.mail).toEqual([]);
  });
});
