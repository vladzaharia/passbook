import { describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { reviewed } from '../scan/profile-checks-fixture.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { decideProfileRequest, profileDecisionNotice } from './decision.ts';
import { handleProfileFirstUse, recoverProfileFirstUse } from './jobs.ts';
import { deliveryOrganizations, profileEnabled, recordProfileEvent } from './profile-rollout.ts';
import { profileSharingInbox } from './sharing-inbox.ts';

describe('independent Test rollout switches', () => {
  it('defaults closed, excludes Live and emits scoped aggregates with no subject or site identifiers', async () => {
    const { ctx } = await fixture(true);
    const points: unknown[] = [];
    const EVENTS = {
      writeDataPoint: (point: unknown) => points.push(point),
    } as AnalyticsEngineDataset;
    const env = { ...ctx.env, EVENTS };
    const local = { ...ctx, env };
    for (const surface of ['prompts', 'views', 'delivery'] as const) {
      expect(profileEnabled(local, surface, 'test')).toBe(true);
      expect(profileEnabled(local, surface, 'live')).toBe(false);
    }
    delete env.PROFILE_PROMPTS_ENABLED;
    env.PROFILE_VIEWS_ENABLED = 'true';
    env.PROFILE_DELIVERY_ENABLED = '0';
    for (const surface of ['prompts', 'views', 'delivery'] as const)
      expect(profileEnabled(local, surface, 'test')).toBe(false);
    recordProfileEvent(local, 'views', 'conflict');
    recordProfileEvent(local, 'delivery', 'propagated', 42);
    expect(points).toEqual(
      [
        'prompts.blocked',
        'views.blocked',
        'delivery.blocked',
        'views.conflict',
        'delivery.propagated',
      ].map((outcome, index) => ({
        indexes: ['platform'],
        blobs: ['profile.rollout', '', '', '', outcome, 'test'],
        doubles: [index === 4 ? 42 : 1],
      })),
    );
  });

  it('closes account prompts and delivery for an invalid session list but allows an omitted list', async () => {
    const f = await fixture(false, true);
    const { ctx, owner, pass, request } = f;
    const site = { orgId: pass.orgId };
    const inbox = () => profileSharingInbox(ctx, owner.principal, { limit: 1 });
    delete ctx.env.PROFILE_TEST_SESSION_IDS;
    expect((await inbox()).items).toMatchObject([{ requestId: request.id }]);
    expect(deliveryOrganizations(ctx)).toBeNull();
    const notice = await profileDecisionNotice(ctx, owner.principal, request.id);
    const decide = (operation: 'accept' | 'decline') =>
      decideProfileRequest(
        ctx,
        owner.principal,
        request.id,
        { operation, expectedRevision: notice.revision, noticeDigest: notice.noticeDigest },
        key(),
      );
    for (const invalid of ['', 'session,*']) {
      ctx.env.PROFILE_TEST_SESSION_IDS = invalid;
      for (const surface of ['prompts', 'views', 'delivery'] as const)
        expect(profileEnabled(ctx, surface, 'test', site)).toBe(false);
      expect((await inbox()).items).toEqual([]);
      expect(deliveryOrganizations(ctx)).toEqual([]);
      await expect(decide('accept')).rejects.toMatchObject({ status: 409 });
    }
    await decide('decline');
    delete ctx.env.PROFILE_TEST_SESSION_IDS;
    await f.decide('accept');
    ctx.env.PROFILE_TEST_SESSION_IDS = '';
    await f.decide('withdraw');
  });

  it('limits prompts to the selected Test organization and scanner session', async () => {
    const f = await fixture(true, true);
    const other = await fixture(true, true, {}, f.owner);
    const firstSite = await first<{ session_id: string }>(
      f.db,
      'SELECT session_id FROM scanning_devices WHERE scanner_id=?',
      [f.scanner.id],
    );
    if (!firstSite) throw new Error('Missing Test site.');
    const outside = await f.device(f.ctx.ids.id());
    for (const env of [f.kit.env, other.kit.env]) {
      env.PROFILE_TEST_ORG_IDS = f.pass.orgId;
      env.PROFILE_TEST_SESSION_IDS = firstSite.session_id;
    }
    const page = await profileSharingInbox(f.ctx, f.owner.principal, { limit: 1 });
    expect(page.items).toMatchObject([{ requestId: f.request.id }]);
    expect(page.nextCursor).toBeNull();
    expect(await (await f.preflight()).json()).toMatchObject({ step: 'review' });
    expect(await (await f.preflight(outside.headers)).json()).toEqual({ step: 'desk' });
    expect(await (await other.preflight()).json()).toEqual({ step: 'desk' });
    await f.decide('accept');
    await expect(other.decide('accept')).rejects.toMatchObject({ status: 404 });
    f.kit.env.PROFILE_TEST_ORG_IDS = '*';
    expect(await (await f.preflight()).json()).toEqual({ step: 'desk' });
    await f.decide('withdraw');
  });

  it('hides pending prompts and refuses a cached approval while preserving required admission fences', async () => {
    const f = await fixture(true, true);
    const { ctx, kit, scanner, body, request, owner } = f;
    const notice = await profileDecisionNotice(ctx, owner.principal, request.id);
    const firstReview = await (await f.preflight()).json<{
      request: { attemptId: string; termsDigest: string };
    }>();
    kit.env.PROFILE_PROMPTS_ENABLED = '0';
    expect(await (await f.preflight()).json()).toEqual({ step: 'desk' });
    expect(await profileSharingInbox(ctx, owner.principal, { limit: 25 })).toMatchObject({
      items: [],
    });
    await expect(
      decideProfileRequest(
        ctx,
        owner.principal,
        request.id,
        {
          operation: 'accept',
          expectedRevision: notice.revision,
          noticeDigest: notice.noticeDigest,
        },
        key(),
      ),
    ).rejects.toMatchObject({ status: 409 });
    const { attemptId, termsDigest } = firstReview.request;
    const customer = (command: object) =>
      kit.post(scanner.headers, `/profile-checks/${attemptId}/customer`, command);
    expect((await customer({ operation: 'handoff', termsDigest })).status).toBe(409);
    expect((await customer({ operation: 'cancel' })).status).toBe(200);
    expect(
      (await kit.post(scanner.headers, '/actions', { ...body, clientTs: kit.clock.now() })).status,
    ).toBe(409);
    expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
  });

  it('withdraws a grant even with all switches off and refuses an already matched continuation', async () => {
    const f = await reviewed();
    expect((await f.outcome()).status).toBe(200);
    const { kit, scanner } = f;
    kit.env.PROFILE_VIEWS_ENABLED = '0';
    expect(
      await (
        await kit.post(scanner.headers, `/profile-checks/${f.attemptId}/view`, {
          operation: 'open',
        })
      ).json(),
    ).toEqual({ step: 'desk' });
    expect((await f.act()).status).toBe(409);
    kit.env.PROFILE_PROMPTS_ENABLED = '0';
    kit.env.PROFILE_DELIVERY_ENABLED = '0';
    expect(await profileSharingInbox(f.ctx, f.owner.principal, { limit: 25 })).toMatchObject({
      items: [{ requestId: f.request.id, state: 'approved' }],
    });
    await f.decide('withdraw');
    kit.env.PROFILE_VIEWS_ENABLED = '1';
    expect((await f.act()).status).toBe(409);
    expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
    expect(
      await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
    ).toEqual({ state: 'withdrawn' });
  });

  it('blocks pending first-use delivery and recovery without interrupting ordinary Test admission', async () => {
    const f = await fixture(false, false, {
      purpose: 'visit_receipt',
      channel: 'email_delivery',
      outputs: ['email'],
      assurance: 'endpoint',
      allowedAskAt: ['first_scan'],
      allowedRequired: [false],
    });
    const { kit, pass, scanner } = f;
    await f.decide('accept');
    kit.env.PROFILE_DELIVERY_ENABLED = '0';
    expect(
      await (
        await kit.post(scanner.headers, '/actions', {
          ...f.body,
          clientTs: kit.clock.now(),
        })
      ).json(),
    ).toMatchObject({ kind: 'ok' });
    const job = createJobContext(kit.env, 'profile.first_use', { clock: kit.clock });
    const deliver = () =>
      handleProfileFirstUse({ kind: 'profile.first_use', orgId: pass.orgId, passId: pass.id }, job);
    await deliver();
    await recoverProfileFirstUse(job);
    const delivery = () =>
      first(f.db, 'SELECT id FROM profile_deliveries WHERE request_id=?', [f.request.id]);
    expect(await delivery()).toBeNull();
    await f.decide('withdraw');
    kit.env.PROFILE_DELIVERY_ENABLED = '1';
    await deliver();
    await recoverProfileFirstUse(job);
    expect(await delivery()).toBeNull();
  });
});
