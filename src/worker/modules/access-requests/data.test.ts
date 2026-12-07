import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { all, batch, first, run } from '../../platform/db.ts';
import { createDetachedContext, type ServiceContext } from '../../platform/service-context.ts';
import { h, setup, teardown } from '../api-keys/test-kit.ts';
import { DAY, linkInvitation, request, seed } from './access-requests-test-fixtures.ts';
import { assertRequestPending, markInvitedStmts } from './links.ts';
import { upsertRequest } from './repo-submit.ts';
import { dailyAccessRequests, eraseAccessRequests } from './retention.ts';

let ctx: ServiceContext;
let n = 0;
const addr = () => `person${++n}@data.example`;
beforeEach(async () => {
  await setup();
  ctx = createDetachedContext(h.env, { clock: h.clock });
});
afterEach(teardown);

const rowOf = (id: string) =>
  first<Record<string, unknown>>(h.env.DB, 'SELECT * FROM access_requests WHERE id = ?', [id]);

describe('upsertRequest', () => {
  it('stores one open row and counts a resubmit without changing the stored fields', async () => {
    const email = addr();
    const first = await upsertRequest(h.env.DB, 'a1', request(email), 1000);
    const again = await upsertRequest(
      h.env.DB,
      'a2',
      request(email, { name: 'Other', message: 'changed' }),
      2000,
    );
    expect(first).toMatchObject({ id: 'a1', resubmit: false, count: 1 });
    expect(again).toMatchObject({ id: 'a1', resubmit: true, count: 2 });
    expect(again.stored).toMatchObject({ name: 'Maya Lin', message: 'Hello' });
    expect(await rowOf('a1')).toMatchObject({
      name: 'Maya Lin',
      message: 'Hello',
      submit_count: 2,
      created_at: 1000,
      last_submitted_at: 2000,
      updated_at: 2000,
    });
    expect(await rowOf('a2')).toBeNull();
  });

  it('starts a new row once the earlier request was accepted', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    await linkInvitation(ctx, id, email, { accepted: true });
    const next = await upsertRequest(h.env.DB, 'b2', request(email), ctx.clock.now() + 5);
    expect(next).toMatchObject({ id: 'b2', resubmit: false });
    expect(await rowOf(id)).toMatchObject({ status: 'done' });
  });

  it('a declined request does not absorb a new submit', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    await run(
      h.env.DB,
      "UPDATE access_requests SET status = 'declined', declined_at = 1 WHERE id = ?",
      [id],
    );
    const next = await upsertRequest(h.env.DB, 'c2', request(email), 9);
    expect(next).toMatchObject({ id: 'c2', resubmit: false });
  });
});

describe('assertRequestPending and markInvitedStmts', () => {
  it('passes for a fresh request and refuses a missing one', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    await expect(assertRequestPending(ctx, id, email)).resolves.toBeUndefined();
    await expect(assertRequestPending(ctx, id, addr())).rejects.toMatchObject({ status: 409 });
    await expect(assertRequestPending(ctx, 'nope', email)).rejects.toMatchObject({
      code: 'ACCESS_REQUEST_NOT_PENDING',
    });
  });

  it('a live or accepted invitation blocks; revoked and expired ones do not', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    await linkInvitation(ctx, id, email, { revoked: true });
    await linkInvitation(ctx, id, email, { expiresIn: -DAY, claimIn: -DAY / 2 });
    await expect(assertRequestPending(ctx, id, email)).resolves.toBeUndefined();
    await linkInvitation(ctx, id, email);
    await expect(assertRequestPending(ctx, id, email)).rejects.toMatchObject({ status: 409 });
  });

  it('an accepted invitation blocks', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    await linkInvitation(ctx, id, email, { accepted: true });
    await expect(assertRequestPending(ctx, id, email)).rejects.toMatchObject({ status: 409 });
  });

  it('the guard aborts the whole batch when another invitation is live', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    await linkInvitation(ctx, id, email);
    const now = ctx.clock.now();
    const stmts = markInvitedStmts(ctx, { requestId: id, invitationId: 'new-inv', email, now });
    await expect(batch(h.env.DB, stmts)).rejects.toThrow();
    expect(
      await all(h.env.DB, "SELECT 1 FROM audit_log WHERE action = 'access_request.invite'"),
    ).toHaveLength(0);
  });

  it('on a pending request it touches the row and audits the invite', async () => {
    const email = addr();
    const id = await seed(ctx, email);
    const now = ctx.clock.now() + 50;
    await batch(
      h.env.DB,
      markInvitedStmts(ctx, {
        requestId: id,
        invitationId: 'inv-1',
        email,
        now,
        actor: { actorType: 'user', actorId: 'u1' },
      }),
    );
    expect(await rowOf(id)).toMatchObject({ updated_at: now });
    const audit = await first<{ actor_type: string; target_id: string; detail: string }>(
      h.env.DB,
      "SELECT actor_type, target_id, detail FROM audit_log WHERE action = 'access_request.invite'",
    );
    expect(audit).toMatchObject({ actor_type: 'user', target_id: id });
    expect(JSON.parse(audit?.detail ?? '{}')).toEqual({ invitationId: 'inv-1' });
  });
});

describe('retention', () => {
  it('closes accepted requests and drops declined and done ones after 90 days only', async () => {
    const now = ctx.clock.now();
    const old = now - 91 * DAY;
    const accepted = addr();
    const acceptedId = await seed(ctx, accepted);
    await linkInvitation(ctx, acceptedId, accepted, { accepted: true });
    const declinedOld = await seed(ctx, addr());
    const declinedNew = await seed(ctx, addr());
    const pending = await seed(ctx, addr());
    await run(
      h.env.DB,
      "UPDATE access_requests SET status = 'declined', declined_at = ? WHERE id = ?",
      [old, declinedOld],
    );
    await run(
      h.env.DB,
      "UPDATE access_requests SET status = 'declined', declined_at = ? WHERE id = ?",
      [now - DAY, declinedNew],
    );
    await dailyAccessRequests(ctx);
    expect(await rowOf(acceptedId)).toMatchObject({ status: 'done' });
    expect(await rowOf(declinedOld)).toBeNull();
    expect(await rowOf(declinedNew)).not.toBeNull();
    expect(await rowOf(pending)).not.toBeNull();
  });

  it('drops open requests nobody acted on after 365 days, unless an invitation is live', async () => {
    const now = ctx.clock.now();
    const old = now - 366 * DAY;
    const stale = await seed(ctx, addr());
    const recent = await seed(ctx, addr());
    const heldEmail = addr();
    const held = await seed(ctx, heldEmail);
    await linkInvitation(ctx, held, heldEmail);
    for (const id of [stale, held])
      await run(h.env.DB, 'UPDATE access_requests SET last_submitted_at = ? WHERE id = ?', [
        old,
        id,
      ]);
    await dailyAccessRequests(ctx);
    expect(await rowOf(stale)).toBeNull();
    expect(await rowOf(recent)).not.toBeNull();
    expect(await rowOf(held)).not.toBeNull();
  });

  it('erasure removes the rows of the given addresses only', async () => {
    const mine = addr();
    const theirs = addr();
    const a = await seed(ctx, mine);
    const b = await seed(ctx, theirs);
    expect(await eraseAccessRequests(ctx, [mine])).toBe(1);
    expect(await rowOf(a)).toBeNull();
    expect(await rowOf(b)).not.toBeNull();
  });
});
