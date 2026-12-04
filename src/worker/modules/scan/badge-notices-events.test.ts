import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BADGE_SETUP_COPY } from '../../../shared/copy/scan-badges.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { firstBody, NEW_PIN, putPin } from '../me/first-set-test-fixtures.ts';
import { HOLDER, noticeScene } from './badge-notices-test-fixtures.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
});
afterEach(() => h.restore());

const inviteSubject = BADGE_SETUP_COPY.inviteSubject.replace('{org}', 'Acme');

describe('who is mailed for each badge event, Live', () => {
  it('link with a code: the holder is invited and the admins are told it was linked', async () => {
    const n = await noticeScene(h);
    const linked = await n.link();
    expect(linked.res.status).toBe(201);
    expect(n.sent()).toEqual(
      [`${HOLDER} | ${inviteSubject}`, `${n.adminEmail} | Staff badge linked in Acme`].sort(),
    );
  });

  it('link for a person who already has a PIN: both are told it was linked, no invite', async () => {
    const n = await noticeScene(h);
    await n.seedPin(NEW_PIN);
    const linked = await n.link();
    expect(linked.res.status).toBe(201);
    expect(n.sent()).toEqual(
      [
        `${HOLDER} | Your pass is now a staff badge`,
        `${n.adminEmail} | Staff badge linked in Acme`,
      ].sort(),
    );
  });

  it('resend invite: the holder only, the admins hear nothing', async () => {
    const n = await noticeScene(h);
    n.mail.length = 0;
    const res = await n.adminCall('live', 'POST', `badges/${n.s.badgeId}/invite`);
    expect(res.status).toBeLessThan(300);
    expect(n.mail.length).toBeGreaterThan(0);
    expect(n.sent()).toEqual([`${HOLDER} | ${inviteSubject}`]);
  });

  it('admin PIN reset: the holder and the admins', async () => {
    const n = await noticeScene(h);
    await n.seedPin(NEW_PIN);
    n.mail.length = 0;
    const res = await n.adminCall('live', 'POST', 'badge-pin/reset', {});
    expect(res.status).toBeLessThan(300);
    expect(n.sent()).toEqual(
      [`${HOLDER} | Your badge PIN was reset`, `${n.adminEmail} | Badge PIN reset in Acme`].sort(),
    );
  });

  it('first PIN set: the holder reads pin_set and the admins read Badge ready', async () => {
    const n = await noticeScene(h);
    await n.s.issue(n.s.badgeId);
    n.mail.length = 0;
    const res = await putPin(h, n.s.staff.id, n.s.session.headers, firstBody(n.s.badgeId));
    expect(res.status).toBeLessThan(300);
    expect(n.subjects(HOLDER)).toEqual(['Your badge PIN was set']);
    expect(n.subjects(n.adminEmail)).toHaveLength(1);
    expect(n.subjects(n.adminEmail)[0]).toContain(BADGE_SETUP_COPY.readySubject);
  });

  it('a PIN change after Badge ready: pin_set to the holder, and Badge ready is never sent again', async () => {
    const n = await noticeScene(h);
    await n.s.issue(n.s.badgeId);
    n.mail.length = 0;
    expect(
      (await putPin(h, n.s.staff.id, n.s.session.headers, firstBody(n.s.badgeId))).status,
    ).toBe(200);
    h.clock.advance(1000);
    const change = await putPin(h, n.s.staff.id, n.s.session.headers, {
      current: NEW_PIN,
      pin: '715926',
    });
    expect(change.status).toBe(200);
    const readyMails = n.mail.filter((m) => m.subject.includes(BADGE_SETUP_COPY.readySubject));
    expect(readyMails).toHaveLength(1);
    // A door-role change tells only the holder; the admins keep the one Badge ready.
    expect(n.subjects(n.adminEmail)).toHaveLength(1);
    expect(n.subjects(HOLDER)).toEqual(['Your badge PIN was set', 'Your badge PIN was set']);
  });

  it('Not me: the admins only, and the holder hears nothing', async () => {
    const n = await noticeScene(h);
    n.mail.length = 0;
    const res = await h.call(`/api/v1/me/badges/${n.s.staff.id}/not-me`, {
      method: 'POST',
      headers: { ...n.s.session.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ badgeId: n.s.badgeId }),
    });
    expect(res.status).toBeLessThan(300);
    expect(n.sent()).toEqual([`${n.adminEmail} | Badge PIN reported as not theirs in Acme`]);
  });

  it('unlink: the holder and the admins', async () => {
    const n = await noticeScene(h);
    n.mail.length = 0;
    const res = await n.adminCall('live', 'DELETE', `badges/${n.s.badgeId}`);
    expect(res.status).toBeLessThan(300);
    expect(n.sent()).toEqual(
      [
        `${HOLDER} | Your pass is no longer a staff badge`,
        `${n.adminEmail} | Staff badge unlinked in Acme`,
      ].sort(),
    );
  });
});
