import { expect, it } from 'vitest';
import { makeSession } from '../../../../test/helpers/index.ts';
import { ScanOutcomeSchema } from '../../../shared/contracts/scan.ts';
import { first, run } from '../../platform/db.ts';
import { resolveSession } from '../auth/sessions.ts';
import { tagAuthorityOf } from '../nfc/tags-admin.ts';
import { changeBinding } from '../nfc/tags-rebind.ts';
import { putPassCheckIn } from '../passes/check-in.ts';
import { tenantAuthorityOf } from '../passes/http.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { cancelAdmission, confirmAdmission, previewAdmission } from './party-preselection.ts';
import { enrolledSunTag, sunCounter, sunKeyset, sunTap } from './sun-test-fixtures.ts';
import { key } from './test-kit.ts';

async function ticketPair(f: Awaited<ReturnType<typeof partyFixture>>) {
  const second = await f.invite(2);
  const selection = {
    ...f.selection,
    guestApprovals: [...f.selection.guestApprovals, second.guestApproval.id],
  };
  const { digest } = await previewAdmission(f.ctx, f.member.principal, selection);
  return confirmAdmission(f.ctx, f.member.principal, { selection, digest });
}

async function prepare(mixed = false, setup: Parameters<typeof partyFixture>[5] = {}) {
  const f = await partyFixture(true, false, false, 'when_added', true, setup);
  const { kit, db, entry, selection } = f;
  await run(
    db,
    "INSERT INTO settings(scope,key,value,updated_at) VALUES (?, 'nfc.tags', ?, 1) ON CONFLICT(scope,key) DO UPDATE SET value=excluded.value",
    [`org:${kit.org.id}`, JSON.stringify({ enabled: true })],
  );
  const uid = '04112233445566';
  const group = mixed ? await f.mixed() : undefined;
  const approval =
    group?.approval ?? (setup.included === 0 ? await ticketPair(f) : await f.confirm());
  const post = (path: string, body: object) => kit.post(entry.headers, path, body);
  const review = (tag: object) => post('/parties/review', { method: 'nfc', tag });
  const admit = (tag: object) =>
    post('/parties', {
      idempotencyKey: selection.operationKey,
      approvalId: approval.id,
      input: { method: 'nfc', tag },
      actionId: 'check_in',
    });
  const used = () => first(db, 'SELECT used FROM membership_allowances WHERE id=?', [f.allowance]);
  async function secure() {
    const ks = await sunKeyset(kit, kit.org.id, { mode: 'test' });
    const { tagId, bindingId } = await enrolledSunTag(
      kit,
      ks,
      uid,
      { id: selection.passId, orgId: kit.org.id, mode: 'test' },
      20,
    );
    return {
      tag: await sunTap(ks, uid, 21),
      tagId,
      bindingId,
      counter: () => sunCounter(kit, tagId),
    };
  }
  return { ...f, uid, post, approval, review, admit, used, secure, group };
}

it('reviews a TrueTag without consuming it and confirms one three-person party across response loss', async () => {
  const f = await prepare();
  const { tag, counter } = await f.secure();
  const resolve = (input: object) =>
    f.post('/resolve', { input, idempotencyKey: key(), clientTs: f.kit.ctx.clock.now() });
  const group = await resolve({ method: 'nfc', tag });
  expect(group.status, await group.clone().text()).toBe(200);
  const presented = ScanOutcomeSchema.parse(await group.json());
  expect(presented).toMatchObject({ kind: 'ready', partyReady: true });
  for (const change of [
    { kind: 'refused' },
    { replay: true },
    { card: null },
    { card: { ...presented.card, mode: 'live' } },
    { optionalView: true },
  ])
    expect(ScanOutcomeSchema.safeParse({ ...presented, ...change }).success).toBe(false);
  const solo = await resolve({ method: 'camera', code: await f.kit.codeOf((await f.pass()).id) });
  const result = await solo.json();
  expect(result).toMatchObject({ kind: 'ready' });
  expect(result).not.toHaveProperty('partyReady');
  const review = await f.review(tag);
  expect(review.status, await review.clone().text()).toBe(200);
  expect(review.headers.get('cache-control')).toContain('no-store');
  expect(await review.json()).toMatchObject({
    approvalId: f.approval.id,
    included: 2,
    admitted: 3,
  });
  expect(await counter()).toBe(20);
  expect(await f.used()).toEqual({ used: 0 });
  for (const replay of [false, true]) {
    const res = await f.admit(tag);
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await res.json()).toMatchObject({ replay, admitted: 3 });
    expect(await counter()).toBe(21);
  }
  expect(await f.used()).toEqual({ used: 2 });
  expect(await f.totals()).toMatchObject([{ committed: 3 }, { committed: 3 }]);
});

it.each(['admitted', 'revoked', 'capacity'])(
  'keeps one included guest and one independently approved ticket together on a TrueTag (%s)',
  async (result) => {
    const f = await prepare(true);
    if (!f.group) throw new Error('Missing guest fixture');
    const { reservation, guest, guestApproval } = f.group;
    const { tag, counter } = await f.secure();
    expect(await (await f.review(tag)).json()).toMatchObject({
      approvalId: f.approval.id,
      included: 1,
      admitted: 3,
    });
    expect(await counter()).toBe(20);
    if (result === 'revoked') await cancelAdmission(f.ctx, guest.principal, guestApproval.id);
    if (result === 'capacity')
      expect(await f.act((await f.pass()).id)).toMatchObject({ kind: 'ok' });
    const response = await f.admit(tag);
    const ok = result === 'admitted';
    expect(response.status, await response.clone().text()).toBe(ok ? 200 : 409);
    if (ok) {
      const receipt = await response.json<{ receiptId: string }>();
      expect(receipt).toMatchObject({ admitted: 3, replay: false });
      expect(await (await f.admit(tag)).json()).toMatchObject({
        receiptId: receipt.receiptId,
        admitted: 3,
        replay: true,
      });
      expect(await counter()).toBe(21);
    }
    const committed = ok ? 3 : result === 'capacity' ? 1 : 0;
    expect(await f.used()).toEqual({ used: ok ? 1 : 0 });
    expect(
      await first(f.db, 'SELECT state FROM ticket_reservations WHERE id=?', [reservation]),
    ).toEqual({ state: ok ? 'used' : 'held' });
    expect(await f.totals()).toMatchObject([
      { committed, counted: committed },
      { committed, counted: committed },
    ]);
  },
);

it('admits a member, an included guest and a ticket holder on one user-bound TrueTag tap', async () => {
  const f = await prepare(true);
  const { kit, ctx } = f;
  const spare = await kit.scanPass(
    f.templateId,
    {},
    { mode: 'test', holderEmail: f.member.owner.primary_email },
  );
  expect(spare.ownerUserId).toBe(f.selection.expectedUserId);
  const system = { type: 'system', id: null } as const;
  await putPassCheckIn(ctx, system, spare.id, { mode: 'single' }, null);
  await putPassCheckIn(ctx, system, f.selection.passId, { mode: 'unlimited' }, null);
  const { tag, bindingId, counter } = await f.secure();
  const session = await makeSession(kit.fx, { userId: 'admin-1', roles: ['admin'] });
  const auth = await resolveSession(kit.env, kit.clock, session.cookieValue);
  if (!auth) throw new Error('Missing admin session');
  const authority = await tenantAuthorityOf(
    ctx,
    { ...auth, mode: 'test' },
    kit.org.id,
    'passes:operate',
  );
  const bound = await changeBinding(ctx, tagAuthorityOf(authority), bindingId, { binding: 'user' });
  expect(bound.binding).toMatchObject({ scope: 'user', userId: f.selection.expectedUserId });

  const review = await f.review(tag);
  expect(review.status, await review.clone().text()).toBe(200);
  expect(await review.json()).toMatchObject({
    approvalId: f.approval.id,
    included: 1,
    admitted: 3,
  });
  expect(await counter()).toBe(20);
  expect(await f.used()).toEqual({ used: 0 });
  const admitted = await f.admit(tag);
  expect(admitted.status, await admitted.clone().text()).toBe(200);
  expect(await admitted.json()).toMatchObject({ admitted: 3, replay: false });
  expect(await (await f.admit(tag)).json()).toMatchObject({ admitted: 3, replay: true });
  expect(await first(f.db, 'SELECT 1 FROM scan_gates WHERE pass_id = ?', [spare.id])).toBeNull();
  expect(await counter()).toBe(21);
  expect(await f.used()).toEqual({ used: 1 });
  expect(await f.totals()).toMatchObject([
    { committed: 3, counted: 3 },
    { committed: 3, counted: 3 },
  ]);
});

it('accepts an explicitly reviewed Basic membership and rejects an unbound NDEF pass link', async () => {
  const f = await prepare();
  const code = await f.kit.codeOf(f.selection.passId);
  const tag = { uid: f.uid, source: 'native', tech: 'a' };
  const link = { ...tag, ndef: { type: 'U', value: code } };
  expect((await f.review(link)).status).toBe(409);
  expect((await f.admit(link)).status).toBe(409);
  expect(await f.used()).toEqual({ used: 0 });
  const bound = await f.post('/tags/bind', {
    idempotencyKey: key(),
    card: { code, method: 'camera' },
    tag,
  });
  expect(bound.status, await bound.clone().text()).toBe(200);
  const review = await f.review(tag);
  expect(review.status, await review.clone().text()).toBe(200);
  expect(await f.used()).toEqual({ used: 0 });
  const result = await f.admit(tag);
  expect(result.status, await result.clone().text()).toBe(200);
  expect(await result.json()).toMatchObject({ admitted: 3, replay: false });
  expect(await f.used()).toEqual({ used: 2 });
});

it('declines an out-of-date TrueTag confirmation without admitting any party member', async () => {
  const f = await prepare();
  const { tag, tagId } = await f.secure();
  expect((await f.review(tag)).status).toBe(200);
  await run(f.db, 'UPDATE nfc_tag_sun SET ctr=22 WHERE tag_id=?', [tagId]);
  expect((await f.admit(tag)).status).toBe(409);
  expect(await f.used()).toEqual({ used: 0 });
  expect(await f.totals()).toMatchObject([{ committed: 0 }, { committed: 0 }]);
});
it('checks two reserved guest tickets in the same TrueTag grant without using an allowance', async () => {
  const f = await prepare(false, { included: 0 });
  const { tag, counter } = await f.secure();
  const review = await f.review(tag);
  expect(review.status, await review.clone().text()).toBe(200);
  expect(await review.json()).toMatchObject({ admitted: 3, included: 0 });
  const admitted = await f.admit(tag);
  expect(admitted.status, await admitted.clone().text()).toBe(200);
  expect(await admitted.json()).toMatchObject({ admitted: 3, replay: false });
  expect(await counter()).toBe(21);
  expect(await f.used()).toEqual({ used: 0 });
});

it.each([false, true])(
  'a user tag can confirm the party check but never waive a second stop (flag %s)',
  async (flag) => {
    const f = await prepare(false, {
      scan: {
        actions: [
          { id: 'enter', kind: 'check_in', label: 'Let in' },
          { id: 'guest_in', kind: 'take', label: 'Guest credit', input: 'balance' },
        ],
        ...(flag ? { flags: [{ input: 'memberName', label: 'Office review', stop: true }] } : {}),
      },
    });
    const tag = { uid: f.uid, source: 'native', tech: 'a' };
    const bound = await f.post('/tags/bind', {
      idempotencyKey: key(),
      card: { code: await f.kit.codeOf(f.selection.passId), method: 'camera' },
      tag,
      binding: 'user',
    });
    expect(bound.status, await bound.clone().text()).toBe(200);
    const shown = await f.post('/resolve', {
      input: { method: 'nfc', tag },
      idempotencyKey: key(),
      clientTs: f.ctx.clock.now(),
    });
    const pending = ScanOutcomeSchema.parse(await shown.json());
    expect(pending).toMatchObject({
      kind: 'heads_up',
      reason: 'check_required',
      tag: { scope: 'user' },
    });
    expect(pending.partyReady).toBe(flag ? undefined : true);
    const review = await f.review(tag);
    expect(review.status, await review.clone().text()).toBe(flag ? 409 : 200);
    expect(await f.used()).toMatchObject({ used: 0 });
    const result = await f.admit(tag);
    expect(result.status, await result.clone().text()).toBe(flag ? 409 : 200);
    expect(await f.used()).toMatchObject({ used: flag ? 0 : 2 });
  },
);
