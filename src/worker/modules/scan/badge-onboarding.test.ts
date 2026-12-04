import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { recordAudit } from '../audit/service.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { insertEventStmt } from '../events/repo.ts';
import { badgeSignInEventStmt } from '../events/repo-badge-sign-in.ts';
import { badgeOnboardingState } from './badge-onboarding.ts';
import { type NeverKit, neverKit } from './badge-setup-never-test-fixtures.ts';

let k: NeverKit;
beforeEach(async () => {
  k = await neverKit();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const stateOf = async (id: string, mode: 'live' | 'test' = 'live', orgId = k.b.kit.org.id) =>
  (await badgeOnboardingState(k.b.db, orgId, mode, [id], k.now())).get(id);

const saveToGoogle = (passId: string, mode: 'live' | 'test' = 'live') =>
  k.b.db.batch([
    insertEventStmt(k.b.db, {
      id: `ev-${passId}`,
      org_id: k.b.kit.org.id,
      pass_id: passId,
      mode,
      kind: 'wallet.saved',
      device: null,
      actor_type: 'system',
      actor_id: null,
      data: JSON.stringify({ provider: 'google' }),
      at: k.now(),
    }),
  ]);

describe('BO5 derived state', () => {
  it('walks invited, pin_set, ready and shows on the reads', async () => {
    const { body, passId } = await k.link();
    expect((await stateOf(body.id))?.state).toBe('invited');
    expect((await stateOf(body.id))?.inviteCount).toBe(1);
    const list = (await (await k.call('GET', 'badges')).json()) as {
      items: { id: string; onboarding: { state: string } }[];
    };
    expect(list.items.find((i) => i.id === body.id)?.onboarding.state).toBe('invited');

    await k.setPin('FRAGMENT-a');
    expect((await stateOf(body.id))?.state).toBe('pin_set');
    await saveToGoogle(passId);
    const ready = await stateOf(body.id);
    expect(ready?.state).toBe('ready');
    expect(ready?.wallet.google).toBe(true);
  });

  it('reads code_expired once the code is past its expiry', async () => {
    const { body } = await k.link();
    k.b.kit.clock.advance(30 * 86_400_000);
    expect((await stateOf(body.id))?.state).toBe('code_expired');
  });

  it('never shows a Live link in a Test read, or another org', async () => {
    const { body } = await k.link();
    expect(await stateOf(body.id, 'test')).toBeUndefined();
    expect(await stateOf(body.id, 'live', 'other-org')).toBeUndefined();
  });

  it('opens a review on Not me and closes it on dismiss', async () => {
    const { body } = await k.link();
    await recordAudit(jobCtxOf(k.b.kit), {
      orgId: k.b.kit.org.id,
      actorType: 'system',
      actorId: null,
      action: 'scan_staff.badge_pin_not_me',
      targetType: 'scan_staff',
      targetId: k.staffId,
      detail: { badgeId: body.id },
    });
    expect((await stateOf(body.id))?.state).toBe('review');
    k.b.kit.clock.advance(1000);
    const res = await k.call('POST', `badges/${body.id}/review/dismiss`);
    expect(res.status).toBe(200);
    expect((await stateOf(body.id))?.review).toBe(false);
    const rows = await all<{ detail: string }>(
      k.b.db,
      "SELECT detail FROM audit_log WHERE action = 'scan_staff.badge_review_dismiss'",
    );
    expect(rows).toHaveLength(1);
  });
});

describe('BO5 mode and link isolation', () => {
  it('never shows the Live PIN on a Test badge, and leaves the Live read alone', async () => {
    const live = await k.link();
    const testPass = await k.b.pass({ mode: 'test' });
    expect((await k.b.link(k.staffId, testPass.id, { mode: 'test', id: 'tb1' })).ok).toBe(true);
    const testId = 'tb1';
    await k.setPin('FRAGMENT-a');
    await saveToGoogle(testPass.id, 'test');
    const t = await stateOf(testId, 'test');
    expect(t?.pinSetAt).toBeNull();
    expect(t?.state).not.toBe('pin_set');
    expect(t?.state).not.toBe('ready');
    expect((await stateOf(live.body.id))?.state).toBe('pin_set');
    expect((await stateOf(live.body.id))?.pinSetAt).not.toBeNull();
  });

  it('shows no first sign-in on a relinked pass', async () => {
    const { body, passId } = await k.link();
    await k.b.db.batch([
      badgeSignInEventStmt(k.b.db, {
        id: 'si-1',
        orgId: k.b.kit.org.id,
        passId,
        mode: 'live',
        badgeId: body.id,
        at: k.now(),
      }),
    ]);
    expect((await stateOf(body.id))?.firstSignInAt).not.toBeNull();
    await k.call('DELETE', `badges/${body.id}`);
    const res = await k.call('POST', 'badges', { passId, acceptedTags: [] });
    const fresh = (await res.json()) as { id: string };
    expect(fresh.id).not.toBe(body.id);
    expect((await stateOf(fresh.id))?.firstSignInAt).toBeNull();
  });
});

/** Fails the first write batch that runs after the invite counter was bumped, with `error`. */
function failGrantWith(error: Error, badgeId: string) {
  const real = k.b.db.batch.bind(k.b.db);
  let failed = false;
  vi.spyOn(k.b.db, 'batch').mockImplementation(async (statements) => {
    const bumped = await all(
      k.b.db,
      "SELECT 1 FROM counters WHERE key LIKE 'scan:binvite:%' AND instr(key, ?) > 0",
      [badgeId],
    );
    if (!failed && bumped.length > 0) {
      failed = true;
      throw error;
    }
    return real(statements);
  });
}

describe('BO5 invite', () => {
  it('sends three a day, then 429, and writes audit only', async () => {
    const { body } = await k.link();
    const tables = ['scan_staff_badges', 'scan_staff'];
    const before = await Promise.all(tables.map(k.dump));
    for (let i = 0; i < 3; i += 1) {
      k.b.kit.clock.advance(1000);
      const res = await k.call('POST', `badges/${body.id}/invite`);
      expect(res.status).toBe(200);
    }
    expect((await k.call('POST', `badges/${body.id}/invite`)).status).toBe(429);
    expect(await Promise.all(tables.map(k.dump))).toEqual(before);
    const audits = await all(
      k.b.db,
      "SELECT id FROM audit_log WHERE action = 'scan_staff.badge_invite'",
    );
    expect(audits).toHaveLength(3);
    // The link's own notice counts too: link plus three invites.
    expect((await stateOf(body.id))?.inviteCount).toBe(4);
  });

  it('answers 409 BADGE_READY once the badge is set up and in Wallet', async () => {
    const { body, passId } = await k.link();
    await k.setPin('FRAGMENT-a');
    await saveToGoogle(passId);
    const res = await k.call('POST', `badges/${body.id}/invite`);
    expect(res.status).toBe(409);
    expect(await res.text()).toContain('BADGE_READY');
  });

  it('answers 404 for a badge of another person', async () => {
    const res = await k.call('POST', 'badges/missing/invite');
    expect(res.status).toBe(404);
  });

  it('gives the count back after a refusal, keeps it after an unknown error', async () => {
    k.b.kit.clock.advance(5 * 86_400_000);
    const { body } = await k.link();
    failGrantWith(new ConflictError('x', 'SCAN_STAFF_CHANGED'), body.id);
    expect((await k.call('POST', `badges/${body.id}/invite`)).status).toBe(409);
    for (let i = 0; i < 3; i += 1)
      expect((await k.call('POST', `badges/${body.id}/invite`)).status).toBe(200);
    expect((await k.call('POST', `badges/${body.id}/invite`)).status).toBe(429);
  });

  it('keeps the count after an unknown error from the write', async () => {
    k.b.kit.clock.advance(9 * 86_400_000);
    const { body } = await k.link();
    failGrantWith(new Error('boom'), body.id);
    expect((await k.call('POST', `badges/${body.id}/invite`)).status).toBe(500);
    expect((await k.call('POST', `badges/${body.id}/invite`)).status).toBe(200);
    expect((await k.call('POST', `badges/${body.id}/invite`)).status).toBe(200);
    expect((await k.call('POST', `badges/${body.id}/invite`)).status).toBe(429);
  });
});
