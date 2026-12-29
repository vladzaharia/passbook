import { describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { decideProfileRequest } from './decision.ts';
import { delegateRequest, redeemDelegation, revokeDelegation } from './delegation.ts';
import { recoverProfileFirstUse } from './jobs.ts';
import { profileOwner } from './profile-test-fixtures.ts';
import { secondReceipt, setupReceipt as setup } from './receipt-test-fixtures.ts';
import { profileSharingInbox, reviewSharingRequest } from './sharing-inbox.ts';

describe('an optional first-use receipt', () => {
  it('opens only the matching private receipt among two pending visits', async () => {
    const f = await setup();
    const firstVisit = await f.scan();
    const second = await secondReceipt(f);
    expect(firstVisit.receiptLocator).not.toEqual(second.receiptLocator);
    for (const [locator, passId, requestId] of [
      [firstVisit.receiptLocator, f.pass.id, f.request.id],
      [second.receiptLocator, second.pass.id, second.request.id],
    ] as const) {
      const response = await f.preview(locator);
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(await response.json()).toMatchObject({
        passId,
        requestId,
        required: false,
        askAt: 'first_scan',
        state: 'pending',
        policy: { purpose: 'visit_receipt', audienceId: 'beneficiary' },
      });
    }
    const other = await profileOwner(f.ctx);
    expect((await f.preview(second.receiptLocator, other.headers)).status).toBe(404);
    expect((await f.preview('0'.repeat(32))).status).toBe(404);
    await f.decide('decline');
    expect((await f.preview(firstVisit.receiptLocator)).status).toBe(404);
  });

  it('closes a receipt reference at the two-minute boundary', async () => {
    const f = await setup();
    const { receiptLocator } = await f.scan();
    f.kit.clock.advance(119_999);
    expect((await f.preview(receiptLocator)).status).toBe(200);
    f.kit.clock.advance(1);
    expect((await f.preview(receiptLocator)).status).toBe(404);
  });

  it('rejects an undone visit and a disabled delivery surface', async () => {
    const f = await setup();
    const { receiptLocator, scanId } = await f.scan();
    f.kit.env.PROFILE_DELIVERY_ENABLED = '0';
    expect((await f.preview(receiptLocator)).status).toBe(404);
    f.kit.env.PROFILE_DELIVERY_ENABLED = '1';
    await run(f.db, 'UPDATE scans SET undone_by=?,undone_at=? WHERE id=?', [
      f.ctx.ids.id(),
      f.ctx.clock.now(),
      scanId,
    ]);
    expect((await f.preview(receiptLocator)).status).toBe(404);
  });

  it('delivers an at-addition opt-in once on the first eligible visit, without a new offer', async () => {
    const f = await setup('when_added');
    expect(
      await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
    ).toEqual({ state: 'pending' });
    await f.decide('accept');
    await f.deliver();
    expect(await f.receipt()).toBeNull();
    const scan = await f.scan();
    expect(scan.kind).toBe('ok');
    expect(scan).not.toHaveProperty('receiptOffer');
    expect(await f.offer()).toEqual({ scan_id: scan.scanId, decision_id: expect.any(String) });
    await Promise.all([f.deliver(), f.deliver()]);
    expect(await f.receipt()).toEqual({ scan_id: scan.scanId, status: 'captured' });
    await recoverProfileFirstUse(f.job);
    expect(await f.receipt()).toEqual({ scan_id: scan.scanId, status: 'captured' });
    await expect(
      reviewSharingRequest(f.ctx, f.owner.principal, f.request.id),
    ).resolves.toMatchObject({
      state: 'used',
    });
    await expect(f.decide('withdraw')).rejects.toMatchObject({ code: 'PROFILE_DECISION_CONFLICT' });
  });

  it.each(['pending', 'declined', 'withdrawn', 'expired'] as const)(
    'does not release a receipt at addition while %s',
    async (state) => {
      const f = await setup('when_added');
      if (state === 'declined') await f.decide('decline');
      if (state === 'withdrawn' || state === 'expired') await f.decide('accept');
      const scan = await f.scan();
      expect(scan.kind).toBe('ok');
      expect(scan).not.toHaveProperty('receiptOffer');
      if (state === 'withdrawn') await f.decide('withdraw');
      if (state === 'expired') f.kit.clock.advance(3600_000);
      if (state === 'pending') await f.decide('accept');
      await f.deliver();
      await recoverProfileFirstUse(f.job);
      expect(await f.receipt()).toBeNull();
      if (state === 'pending' || state === 'declined') expect(await f.offer()).toBeNull();
    },
  );

  it('opens one offer at the winning action and records one synthetic delivery after approval', async () => {
    const f = await setup();
    expect(await f.offer()).toBeNull();
    const operation = key();
    const visit = await f.scan(f.scanner.headers, operation);
    expect(visit).toMatchObject({
      kind: 'ok',
      receiptOffer: true,
      receiptLocator: expect.stringMatching(/^[0-9a-f]{32}$/),
      replay: false,
    });
    const replay = await f.scan(f.scanner.headers, operation);
    expect(replay).toMatchObject({ replay: true, scanId: visit.scanId });
    expect(replay).not.toHaveProperty('receiptOffer');
    expect(replay).not.toHaveProperty('receiptLocator');
    expect(await f.offer()).toEqual({ scan_id: visit.scanId, decision_id: null });
    expect(
      await first(f.db, 'SELECT state FROM profile_requests WHERE id=?', [f.request.id]),
    ).toEqual({ state: 'pending' });
    await f.deliver();
    expect(await f.receipt()).toBeNull();
    await f.decide('accept');
    await Promise.all([f.deliver(), f.deliver()]);
    await recoverProfileFirstUse(f.job);
    expect(await f.receipt()).toEqual({ scan_id: visit.scanId, status: 'captured' });
    expect((await f.preview(visit.receiptLocator)).status).toBe(404);
    await expect(
      profileSharingInbox(f.ctx, f.owner.principal, { limit: 10, passId: f.pass.id }),
    ).resolves.toMatchObject({ items: [{ requestId: f.request.id, state: 'used' }] });
    expect(
      await first(f.db, 'SELECT count(*) AS n FROM profile_deliveries WHERE request_id=?', [
        f.request.id,
      ]),
    ).toEqual({ n: 1 });
  });
  it.each(['active', 'expired', 'revoked'] as const)(
    'checks delegated receipt delivery at the exact decision right (%s)',
    async (status) => {
      const f = await setup();
      const delegate = await profileOwner(f.ctx);
      const grant = async (action: 'preview' | 'accept') => {
        const { invitation } = await delegateRequest(f.ctx, f.owner.principal, f.pass.id, {
          requestId: f.request.id,
          expectedUserId: f.owner.owner.id,
          action,
          expiresAt: f.ctx.clock.now() + 20_000,
        });
        return redeemDelegation(f.ctx, delegate.principal, f.pass.id, {
          expectedUserId: delegate.owner.id,
          invitation,
        });
      };
      await grant('preview');
      const permission = await grant('accept');
      const notice = await reviewSharingRequest(f.ctx, delegate.principal, f.request.id);
      if (!('decision' in notice) || !notice.decision)
        throw new Error('Expected receipt permission');
      await decideProfileRequest(
        f.ctx,
        delegate.principal,
        f.request.id,
        {
          operation: 'accept',
          expectedRevision: notice.decision.revision,
          noticeDigest: notice.decision.noticeDigest,
          delegationId: permission.id,
        },
        key(),
      );
      const visit = await f.scan();
      if (status === 'expired') f.kit.clock.advance(20_000);
      if (status === 'revoked')
        await revokeDelegation(f.ctx, f.owner.principal, f.pass.id, permission.id, {
          expectedUserId: f.owner.owner.id,
          revision: permission.revision,
        });
      await f.deliver();
      expect(await f.receipt()).toEqual(
        status === 'active' ? { scan_id: visit.scanId, status: 'captured' } : null,
      );
    },
  );
  it('binds an advance approval to only the winning first action', async () => {
    const f = await setup();
    await f.decide('accept');
    await f.deliver();
    expect(await f.receipt()).toBeNull();
    const other = await f.device();
    const visits = await Promise.all([f.scan(), f.scan(other.headers)]);
    const won = visits.filter((v) => v.kind === 'ok');
    expect(won).toHaveLength(1);
    expect(visits.every((visit) => !visit.receiptOffer)).toBe(true);
    expect(await f.offer()).toMatchObject({
      scan_id: won[0]?.scanId,
      decision_id: expect.any(String),
    });
    await f.deliver();
    expect(await f.receipt()).toEqual({ scan_id: won[0]?.scanId, status: 'captured' });
  });
  it('offers only the winning new scan and never a delayed or suppressed result', async () => {
    const f = await setup();
    const other = await f.device();
    const results = await Promise.all([f.scan(), f.scan(other.headers)]);
    expect(results.filter((v) => v.receiptOffer)).toEqual(results.filter((v) => v.kind === 'ok'));
    expect(await f.offer()).toMatchObject({ scan_id: results.find((v) => v.receiptOffer)?.scanId });
    const delayed = await setup();
    const late = await delayed.scan(
      delayed.scanner.headers,
      key(),
      delayed.kit.clock.now() - 60_000,
    );
    expect(late.kind).toBe('ok');
    expect(late).not.toHaveProperty('receiptOffer');
    const declined = await setup();
    await declined.decide('decline');
    const refusal = await declined.scan();
    expect(refusal.kind).toBe('ok');
    expect(refusal).not.toHaveProperty('receiptOffer');
    await declined.deliver();
    await recoverProfileFirstUse(declined.job);
    expect(await declined.receipt()).toBeNull();
    expect(await declined.offer()).toBeNull();
    const blocked = await setup();
    blocked.kit.env.PROFILE_PROMPTS_ENABLED = '0';
    expect(await blocked.scan()).not.toHaveProperty('receiptOffer');
    const paused = await setup();
    paused.kit.env.PROFILE_DELIVERY_ENABLED = '0';
    expect(await paused.scan()).not.toHaveProperty('receiptOffer');
  });

  it('projects a private receipt reference on a new kiosk welcome and no offer on replay', async () => {
    const f = await setup();
    const kiosk = await pairKiosk(f.kit, f.tpl, { direction: 'in' }, { mode: 'test' });
    await run(
      f.db,
      `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
      SELECT ?,session_id,org_id,mode,'phone','phone','{}' FROM scanning_devices WHERE scanner_id=?`,
      [kiosk.id, f.scanner.id],
    );
    const body = { ...f.body.input, scanId: key() };
    const scan = () => f.kit.post(kiosk.headers, '', body);
    const welcome = await (await scan()).json();
    expect(welcome).toMatchObject({
      screen: 'welcome',
      receiptOffer: true,
      receiptLocator: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    expect(welcome).not.toHaveProperty('maskedEmail');
    expect(welcome).not.toHaveProperty('handoff');
    expect(JSON.stringify(welcome)).not.toContain(f.pass.id);
    expect(JSON.stringify(welcome)).not.toContain(f.request.id);
    const replay = await (await scan()).json();
    expect(replay).not.toHaveProperty('receiptOffer');
    expect(replay).not.toHaveProperty('receiptLocator');
  });

  it('stops after endpoint change, withdrawal or reversal', async () => {
    const changed = await setup();
    await changed.decide('accept');
    await changed.scan();
    await run(changed.db, 'UPDATE test_people SET recovery_epoch=recovery_epoch+1 WHERE org_id=?', [
      changed.pass.orgId,
    ]);
    await changed.deliver();
    expect(await changed.receipt()).toBeNull();
    const withdrawn = await setup();
    await withdrawn.decide('accept');
    await withdrawn.scan();
    await withdrawn.decide('withdraw');
    await withdrawn.deliver();
    expect(await withdrawn.receipt()).toBeNull();
    const reversed = await setup();
    await reversed.decide('accept');
    const scan = await reversed.scan();
    await run(reversed.db, 'UPDATE scans SET undone_by=?,undone_at=? WHERE id=?', [
      reversed.ctx.ids.id(),
      reversed.ctx.clock.now(),
      scan.scanId,
    ]);
    await reversed.deliver();
    expect(await reversed.receipt()).toBeNull();
  });
});
