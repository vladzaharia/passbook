import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { harness, type TestHarness } from '../auth/test-support.ts';
import { grantScanMembership } from '../scan/test-kit.ts';
import { captureMail, firstBody, putPin, setupFirstSet } from './first-set-test-fixtures.ts';

let h: TestHarness;
beforeEach(async () => {
  h = await harness();
  captureMail(h);
});
afterEach(() => h.restore());

type Mode = 'live' | 'test';
interface BadgeRead {
  onboarding: { state: string; review: boolean };
}

/** A holder with a Live badge (PIN set) and a Test badge, plus an org admin to read and dismiss. */
async function scene() {
  const s = await setupFirstSet(h);
  const test = await s.link('test');
  const first = await putPin(h, s.staff.id, s.session.headers, firstBody(s.badgeId));
  expect(first.status).toBe(200);
  // The database is shared by the tests of a file, and an email is unique.
  const adminUser = await makeUser(s.f, { primaryEmail: `${s.f.ids.id()}.boss@org.test` });
  await grantScanMembership(s.f, s.org.id, adminUser.id);
  const admin = await makeSession(s.f, { userId: adminUser.id });
  const adminCall = (mode: Mode, method: string, sub: string, body?: unknown) =>
    h.call(`/api/v1/scan-staff/${s.staff.id}/${sub}?orgId=${s.org.id}`, {
      method,
      headers: {
        ...admin.headers,
        ...(mode === 'test' ? { 'x-passbook-mode': 'test' } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const read = async (mode: Mode, badgeId: string) => {
    const res = await adminCall(mode, 'GET', `badges/${badgeId}`);
    expect(res.status).toBe(200);
    return ((await res.json()) as BadgeRead).onboarding;
  };
  const listState = async (mode: Mode) => {
    const res = await h.call(`/api/v1/scan-staff?orgId=${s.org.id}`, {
      headers: { ...admin.headers, ...(mode === 'test' ? { 'x-passbook-mode': 'test' } : {}) },
    });
    expect(res.status).toBe(200);
    const items = ((await res.json()) as { items: { id: string; badgeState: string }[] }).items;
    return items.find((i) => i.id === s.staff.id)?.badgeState;
  };
  const notMe = async (badgeId: string) => {
    h.clock.advance(1000);
    const res = await h.call(`/api/v1/me/badges/${s.staff.id}/not-me`, {
      method: 'POST',
      headers: { ...s.session.headers, 'content-type': 'application/json' },
      body: JSON.stringify({ badgeId }),
    });
    expect(res.status).toBe(200);
  };
  const dismiss = async (badgeId: string, mode: Mode = 'live') => {
    h.clock.advance(1000);
    const res = await adminCall(mode, 'POST', `badges/${badgeId}/review/dismiss`);
    expect(res.status).toBe(200);
  };
  return { s, test, adminCall, read, listState, notMe, dismiss };
}

describe('review derivation', () => {
  it('raises the review state on a Not me report, on the badge and on the staff list', async () => {
    const r = await scene();
    expect(await r.read('live', r.s.badgeId)).toMatchObject({ review: false });
    expect(await r.listState('live')).not.toBe('review');
    await r.notMe(r.s.badgeId);
    expect(await r.read('live', r.s.badgeId)).toEqual(
      expect.objectContaining({ state: 'review', review: true }),
    );
    expect(await r.listState('live')).toBe('review');
  });

  it('clears on dismiss', async () => {
    const r = await scene();
    await r.notMe(r.s.badgeId);
    expect((await r.read('live', r.s.badgeId)).review).toBe(true);
    await r.dismiss(r.s.badgeId);
    const after = await r.read('live', r.s.badgeId);
    expect(after.review).toBe(false);
    expect(after.state).not.toBe('review');
  });

  it('clears on a later PIN reset of the person', async () => {
    const r = await scene();
    await r.notMe(r.s.badgeId);
    h.clock.advance(1000);
    const reset = await r.adminCall('live', 'POST', 'badge-pin/reset', {});
    expect(reset.status).toBe(200);
    expect((await r.read('live', r.s.badgeId)).review).toBe(false);
  });

  it('raises again on a second report after a dismiss', async () => {
    const r = await scene();
    await r.notMe(r.s.badgeId);
    await r.dismiss(r.s.badgeId);
    expect((await r.read('live', r.s.badgeId)).review).toBe(false);
    // One report per badge per day is claimed; free the claim so the next one is a new report.
    await run(h.env.DB, 'DELETE FROM counters WHERE instr(key, ?) = 1', [
      `scan:bnotme:${r.s.org.id}:${r.s.badgeId}`,
    ]);
    await r.notMe(r.s.badgeId);
    expect((await r.read('live', r.s.badgeId)).review).toBe(true);
  });

  it('keeps a Test report out of the Live badge, and a Live report out of the Test badge', async () => {
    const r = await scene();
    await r.notMe(r.test.id);
    expect((await r.read('test', r.test.id)).review).toBe(true);
    expect((await r.read('live', r.s.badgeId)).review).toBe(false);
    expect(await r.listState('live')).not.toBe('review');
    await r.dismiss(r.test.id, 'test');
    await r.notMe(r.s.badgeId);
    expect((await r.read('live', r.s.badgeId)).review).toBe(true);
    expect((await r.read('test', r.test.id)).review).toBe(false);
  });
});
