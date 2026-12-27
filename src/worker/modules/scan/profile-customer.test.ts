import { describe, expect, it } from 'vitest';
import {
  CustomerReviewResultSchema,
  CustomerVisitNoticeSchema,
} from '../../../shared/contracts/profile-customer.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { createApp } from '../../app.ts';
import { denyAllStores } from '../../platform/auth.ts';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { createSessionStore } from '../auth/sessions.ts';
import { profilePrivacy, updateProfilePrivacy } from '../data-requests/service-profile.ts';
import { profileOwner } from '../people/profile-test-fixtures.ts';
import { expireHistory } from '../people/repo-retention.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

async function start() {
  const f = await fixture(true, true);
  const step = ProfilePreflightResultSchema.parse(await (await f.preflight()).json());
  if (step.step !== 'review') throw new Error('No customer review');
  const { attemptId, termsDigest } = step.request;
  const start = { operation: 'handoff', termsDigest };
  const command = (body: unknown = start, headers = f.scanner.headers) =>
    f.kit.post(headers, `/profile-checks/${attemptId}/customer`, body);
  const res = await command();
  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toContain('no-store');
  const handoff = CustomerReviewResultSchema.parse(await res.json());
  if (handoff.step !== 'private') throw new Error('No private handoff');
  const app = createApp({
    clock: f.ctx.clock,
    stores: { ...denyAllStores, sessions: createSessionStore(f.ctx.env, f.ctx.clock) },
  });
  const token = { locator: handoff.locator };
  const visit = (operation: string, body: unknown, headers = f.owner.headers, requestKey = key()) =>
    app.request(
      `https://wallet.test/api/v1/me/profile/sharing/visit/${operation}`,
      {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json', 'idempotency-key': requestKey },
        body: JSON.stringify(body),
      },
      f.ctx.env,
    );
  const preview = () => visit('preview', token);
  const choose = async () => {
    const res = await preview();
    expect(res.status).toBe(200);
    const { notice } = CustomerVisitNoticeSchema.parse(await res.json());
    const requestKey = key();
    const body = {
      ...token,
      expectedRevision: notice.revision,
      noticeDigest: notice.noticeDigest,
      operation: 'accept',
    };
    return (input = body) => visit('decision', input, f.owner.headers, requestKey);
  };
  return { ...f, command, attemptId, termsDigest, start, handoff, token, visit, preview, choose };
}

describe('personal return from a shared scanner', () => {
  it('closes a pending return on suspension and preserves held evidence only until release', async () => {
    const f = await start();
    const { ctx, owner, db, pass, attemptId } = f;
    const hold = ctx.ids.id();
    await run(
      db,
      `INSERT INTO retention_holds(id,org_id,pass_id,placed_by_kind,placed_by,reason,created_at)
      VALUES (?,?,?,'platform','p','retention',?)`,
      [hold, pass.orgId, pass.id, ctx.clock.now()],
    );
    const { etag } = await profilePrivacy(ctx, owner.principal);
    const suspend = await updateProfilePrivacy(
      ctx,
      owner.principal,
      {
        expectedUserId: owner.owner.id,
        status: 'suspended',
      },
      etag,
    );
    expect(
      await first(db, 'SELECT state FROM profile_review_attempts WHERE id=?', [attemptId]),
    ).toEqual({ state: 'closed' });
    expect((await f.preview()).status).not.toBe(200);
    await updateProfilePrivacy(
      ctx,
      owner.principal,
      { expectedUserId: owner.owner.id, status: 'erased' },
      suspend.etag,
    );
    const kept = () => first(db, 'SELECT id FROM profile_customer_returns WHERE id=?', [attemptId]);
    await expireHistory(
      createJobContext(ctx.env, 'cron', { clock: { now: () => ctx.clock.now() } }),
    );
    expect(await kept()).toEqual({ id: attemptId });
    await run(db, "UPDATE retention_holds SET released_at=?,released_by='p' WHERE id=?", [
      ctx.clock.now(),
      hold,
    ]);
    await expireHistory(
      createJobContext(ctx.env, 'cron', { clock: { now: () => ctx.clock.now() } }),
    );
    await expireHistory(
      createJobContext(ctx.env, 'cron', { clock: { now: () => ctx.clock.now() } }),
    );
    expect(await kept()).toBeNull();
    expect(
      await first(db, 'SELECT id FROM profile_review_attempts WHERE id=?', [attemptId]),
    ).toBeNull();
    expect((await f.preview()).status).not.toBe(200);
  });
  it('refers a selected record to the desk without creating a private display attempt', async () => {
    const { preflight, body, scanner, db, pass } = await fixture(true, true);
    const res = await preflight(scanner.headers, {
      ...body,
      input: { method: 'manual', passId: pass.id },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ step: 'desk' });
    expect(
      await first(db, 'SELECT id FROM profile_review_attempts WHERE pass_id=?', [pass.id]),
    ).toBeNull();
  });
  it('binds a personal decision to one current scanner, keeps the return opaque and disallows sibling views', async () => {
    const f = await start();
    expect(await (await f.command()).json()).toEqual(f.handoff);
    expect(JSON.stringify(f.handoff)).not.toContain(f.request.id);
    const row = await first(f.db, 'SELECT * FROM profile_customer_returns WHERE id=?', [
      f.attemptId,
    ]);
    expect(JSON.stringify(row)).not.toContain(f.handoff.locator);
    expect((await f.command({ operation: 'accept' })).status).toBe(422);
    const other = await f.device();
    expect((await f.command(f.start, other.headers)).status).toBe(409);
    const second = ProfilePreflightResultSchema.parse(
      await (await f.preflight(other.headers)).json(),
    );
    if (second.step !== 'review') throw new Error('No second attempt');
    const unrelated = await profileOwner(f.ctx);
    expect((await f.visit('preview', f.token, unrelated.headers)).status).toBe(404);
    const decide = await f.choose();
    expect(await (await decide()).json()).toMatchObject({ state: 'approved' });
    expect(await (await decide()).json()).toMatchObject({ state: 'approved' });
    expect((await f.preview()).status).toBe(404);
    expect(await (await f.preflight()).json()).toEqual({ step: 'wait', attemptId: f.attemptId });
    const view = (id: string, headers: typeof f.scanner.headers) =>
      f.kit.post(headers, `/profile-checks/${id}/view`, { operation: 'open' });
    const wrong = await view(second.request.attemptId, other.headers);
    expect(await wrong.clone().json()).toEqual({ step: 'desk' });
    expect(await wrong.text()).not.toContain('Alex');
    expect(await (await view(f.attemptId, f.scanner.headers)).json()).toMatchObject({
      step: 'display',
    });
  });
  it('stops pending reviews on decline without granting, recording an authenticated refusal or reopening on retry', async () => {
    const f = await start();
    const other = await f.device();
    await f.preflight(other.headers);
    const decide = await f.choose();
    const input = { operation: 'decline', termsDigest: f.termsDigest };
    expect(await (await f.command(input)).json()).toEqual({ step: 'stopped' });
    expect(await (await f.command(input)).json()).toEqual({ step: 'stopped' });
    expect((await decide()).status).toBe(404);
    expect(
      await first(
        f.db,
        "SELECT COUNT(*) n FROM profile_review_attempts WHERE request_id=? AND state='closed'",
        [f.request.id],
      ),
    ).toEqual({ n: 2 });
    expect(
      await first(f.db, 'SELECT COUNT(*) n FROM profile_decisions WHERE request_id=?', [
        f.request.id,
      ]),
    ).toEqual({ n: 0 });
    const restart = () => f.preflight(other.headers, { ...f.body, idempotencyKey: key() });
    expect(await (await restart()).json()).toEqual({ step: 'desk' });
    f.kit.clock.advance(900001);
    const signedIn = await f.device();
    expect(
      await (await f.preflight(signedIn.headers, { ...f.body, idempotencyKey: key() })).json(),
    ).toMatchObject({ step: 'review' });
  });
  it('invalidates a late return on stop, session change or expiry', async () => {
    for (const action of ['cancel', 'switched', 'expired']) {
      const f = await start();
      const decide = await f.choose();
      if (action === 'cancel') expect((await f.command({ operation: 'cancel' })).status).toBe(200);
      else if (action === 'switched')
        await run(f.db, 'UPDATE scanners SET config_epoch=config_epoch+1 WHERE id=?', [
          f.scanner.id,
        ]);
      else f.kit.clock.advance(90001);
      expect((await decide()).status).toBe(404);
      expect(
        await first(f.db, 'SELECT COUNT(*) n FROM profile_decisions WHERE request_id=?', [
          f.request.id,
        ]),
      ).toEqual({ n: 0 });
    }
  });
});
