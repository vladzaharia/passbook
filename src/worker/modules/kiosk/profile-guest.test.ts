import { expect, it } from 'vitest';
import { CustomerReviewResultSchema } from '../../../shared/contracts/profile-customer.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { first, run } from '../../platform/db.ts';
import { visitChoice, visitNotice } from '../people/customer-return.ts';
import { fixture } from '../scan/profile-checks-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { pairKiosk } from './lookup-test-fixtures.ts';

async function start(required = true) {
  const f = await fixture(required, true);
  const kiosk = await pairKiosk(f.kit, f.tpl, { direction: 'in' }, { mode: 'test' });
  await run(
    f.db,
    `INSERT INTO scanning_devices(scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT ?,session_id,org_id,mode,'phone','phone','{}' FROM scanning_devices WHERE scanner_id=?`,
    [kiosk.id, f.scanner.id],
  );
  const body = { ...f.body, actionId: 'auto' };
  const post = (path: string, data: object) => f.kit.post(kiosk.headers, path, data);
  const scan = () => post('', { ...body.input, scanId: body.idempotencyKey });
  const review = async (idempotencyKey = body.idempotencyKey) => {
    const response = await post('/profile-checks', { ...body, idempotencyKey });
    expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
    return ProfilePreflightResultSchema.parse(await response.json());
  };
  const read = async () => {
    const result = await review();
    if (result.step !== 'review') throw new Error('No guest review: ' + result.step);
    const { attemptId, termsDigest } = result.request;
    const submit = (operation: 'decline' | 'handoff') =>
      post(`/profile-checks/${attemptId}/customer`, { operation, termsDigest });
    return { attemptId, submit, result };
  };
  return { ...f, kiosk, post, body, scan, review, read };
}

it('returns a neutral guest check before creating a scan, then suppresses after refusal', async () => {
  const f = await start();
  const refused = await f.scan();
  expect(refused.status, JSON.stringify(await refused.clone().json())).toBe(409);
  expect(await refused.json()).toMatchObject({ code: 'PROFILE_REVIEW_REQUIRED' });
  const { attemptId, submit, result } = await f.read();
  expect(JSON.stringify(result)).not.toContain(f.owner.owner.primary_email);
  expect(JSON.stringify(result)).not.toContain(f.pass.id);
  for (const action of ['view', 'outcome', 'referral']) {
    expect(
      (await f.post(`/profile-checks/${attemptId}/${action}`, { operation: 'open' })).status,
    ).toBe(403);
  }
  const response = await submit('decline');
  expect(CustomerReviewResultSchema.parse(await response.json())).toEqual({ step: 'stopped' });
  expect(await f.review(key())).toEqual({ step: 'desk' });
  expect(await first(f.db, 'SELECT 1 FROM scans WHERE scanner_id=?', [f.kiosk.id])).toBeNull();
});

it('uses one ordinary scan for a pass without a required request', async () => {
  const f = await start(false);
  const res = await f.scan();
  expect(res.status, JSON.stringify(await res.clone().json())).toBe(200);
  expect(await res.json()).toMatchObject({ screen: 'welcome' });
  expect(
    await first(f.db, 'SELECT 1 FROM profile_review_attempts WHERE scanner_id=?', [f.kiosk.id]),
  ).toBeNull();
});

it('refuses pass ids, manual codes, NFC fallback and non-default actions', async () => {
  const f = await start();
  for (const input of [
    { passId: f.pass.id, method: 'manual' },
    { ...f.body.input, method: 'manual' },
    { ...f.body.input, method: 'nfc' },
  ]) {
    expect((await f.post('/profile-checks', { ...f.body, input })).ok).toBe(false);
  }
  expect((await f.post('/profile-checks', { ...f.body, actionId: 'check_in' })).ok).toBe(false);
});
async function handoff() {
  const f = await start();
  const { submit, attemptId } = await f.read();
  const response = await submit('handoff');
  expect(response.status, JSON.stringify(await response.clone().json())).toBe(200);
  const token = CustomerReviewResultSchema.parse(await response.json());
  if (token.step !== 'private') throw new Error('No private confirmation');
  const { locator } = token;
  const preview = () => visitNotice(f.ctx, f.owner.principal, locator);
  const { notice, staffedDesk } = await preview();
  expect(staffedDesk).toBe(true);
  const body = {
    operation: 'accept' as const,
    locator,
    expectedRevision: notice.revision,
    noticeDigest: notice.noticeDigest,
  };
  const confirm = () =>
    visitChoice(f.ctx, f.owner.principal, { ...body, staffedDesk: true }, key());
  const deskBody = { ...f.body, idempotencyKey: key(), actionId: 'check_in' };
  const atDesk = async (headers = f.scanner.headers) =>
    ProfilePreflightResultSchema.parse(await (await f.preflight(headers, deskBody)).json());
  return { ...f, preview, confirm, submit, attemptId, atDesk, deskBody, choice: body };
}

it('rejects an already-open phone confirmation when the Lobby customer declines', async () => {
  const f = await handoff();
  expect(CustomerReviewResultSchema.parse(await (await f.submit('decline')).json())).toEqual({
    step: 'stopped',
  });
  await expect(f.confirm()).rejects.toMatchObject({ status: 404 });
  expect(await f.review(key())).toEqual({ step: 'desk' });
  expect(
    await first(f.db, 'SELECT id FROM profile_decisions WHERE pass_id=?', [f.pass.id]),
  ).toBeNull();
  expect(await first(f.db, 'SELECT id FROM scans WHERE pass_id=?', [f.pass.id])).toBeNull();
});

it('accepts a fresh staff scan in the same session only after explicit consent on the customer phone', async () => {
  const f = await handoff();
  await expect(visitChoice(f.ctx, f.owner.principal, f.choice, key())).rejects.toMatchObject({
    status: 404,
  });
  await f.confirm();
  expect(await f.review()).toEqual({ step: 'desk' });
  expect(await f.atDesk((await f.device(f.ctx.ids.id())).headers)).toEqual({ step: 'desk' });
  const target = await f.atDesk();
  if (target.step !== 'wait') throw new Error('No staffed attempt: ' + target.step);
  expect(target.attemptId).not.toEqual(f.attemptId);
  const path = `/profile-checks/${target.attemptId}`;
  const staff = (part: string, body: object) => f.kit.post(f.scanner.headers, part, body);
  expect((await f.post(path + '/view', { operation: 'open' })).status).toBe(403);
  const opened = await staff(path + '/view', { operation: 'open' });
  expect(opened.status, JSON.stringify(await opened.clone().json())).toBe(200);
  const display = StaffProfileViewSchema.parse(await opened.json());
  if (display.step !== 'display') throw new Error('No staff display: ' + display.step);
  expect(
    (
      await staff(path + '/outcome', {
        idempotencyKey: key(),
        receiptId: display.receiptId,
        outcome: 'matched',
      })
    ).status,
  ).toBe(200);
  const act = () =>
    staff('/actions', {
      ...f.deskBody,
      continuation: target.attemptId,
      clientTs: f.ctx.clock.now(),
    });
  expect(await (await act()).json()).toMatchObject({ kind: 'ok' });
  expect(await (await act()).json()).toMatchObject({ kind: 'ok', replay: true });
  expect(
    await first(f.db, 'SELECT count(*) n FROM profile_access_events WHERE pass_id=?', [f.pass.id]),
  ).toEqual({ n: 1 });
  expect(await first(f.db, 'SELECT count(*) n FROM scans WHERE pass_id=?', [f.pass.id])).toEqual({
    n: 1,
  });
});

it('invalidates the return when the lobby is paused and refuses an expired transfer at a real desk', async () => {
  const paused = await handoff();
  await run(paused.db, 'UPDATE scanners SET paused_at=? WHERE id=?', [
    paused.ctx.clock.now(),
    paused.kiosk.id,
  ]);
  await expect(paused.confirm()).rejects.toMatchObject({ status: 404 });
  const expired = await handoff();
  await expired.confirm();
  expired.kit.clock.advance(90_001);
  expect(await expired.atDesk()).toEqual({ step: 'desk' });
  expect(
    await first(expired.db, 'SELECT id FROM profile_access_events WHERE pass_id=?', [
      expired.pass.id,
    ]),
  ).toBeNull();
});
