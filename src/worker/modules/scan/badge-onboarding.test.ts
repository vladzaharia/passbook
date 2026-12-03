import { beforeEach, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
import { recordAudit } from '../audit/service.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { insertEventStmt } from '../events/repo.ts';
import { badgeOnboardingState } from './badge-onboarding.ts';
import { type NeverKit, neverKit } from './badge-setup-never-test-fixtures.ts';

let k: NeverKit;
beforeEach(async () => {
  k = await neverKit();
});

const stateOf = async (id: string, mode: 'live' | 'test' = 'live', orgId = k.b.kit.org.id) =>
  (await badgeOnboardingState(k.b.db, orgId, mode, [id], k.now())).get(id);

const saveToGoogle = (passId: string) =>
  k.b.db.batch([
    insertEventStmt(k.b.db, {
      id: `ev-${passId}`,
      org_id: k.b.kit.org.id,
      pass_id: passId,
      mode: 'live',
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
});
