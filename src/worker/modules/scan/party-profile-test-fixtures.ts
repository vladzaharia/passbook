import { expect } from 'vitest';
import type { ScanManifest } from '../../../passkit/types.ts';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { first } from '../../platform/db.ts';
import { decideProfileRequest, profileDecisionNotice } from '../people/decision.ts';
import { partyFixture } from './party-admission-test-fixtures.ts';
import { confirmAdmission, previewAdmission } from './party-preselection.ts';
import { key } from './test-kit.ts';

export async function setupReviewedParty(
  mixed: boolean | 'tickets' = false,
  askAt: 'when_added' | 'first_scan' = 'when_added',
  lists = false,
  scanPolicy?: ScanManifest,
) {
  const f = await partyFixture(true, lists, true, askAt, true, { scan: scanPolicy });
  const extra = mixed ? await f.invite() : null;
  const additional = mixed === 'tickets' ? await f.invite(2) : null;
  const selection = {
    ...f.selection,
    included: additional ? 0 : extra ? 1 : 2,
    guestApprovals: [extra, additional].flatMap((line) => (line ? [line.guestApproval.id] : [])),
  };
  const preview = await previewAdmission(f.ctx, f.member.principal, selection);
  const approval = await confirmAdmission(f.ctx, f.member.principal, {
    selection,
    digest: preview.digest,
  });
  const input = { code: await f.kit.codeOf(selection.passId), method: 'camera' as const };
  const resolved = await f.kit.post(f.entry.headers, '/resolve', {
    input,
    idempotencyKey: key(),
    clientTs: f.kit.clock.now(),
  });
  expect(await resolved.json()).toMatchObject({ kind: 'ready', partyReady: true });
  const preflight = {
    input,
    actionId: 'check_in',
    idempotencyKey: selection.operationKey,
    partyApproval: approval.id,
  };
  const scan = (body: object) => f.kit.post(f.entry.headers, '/parties', body);
  const body = {
    approvalId: approval.id,
    idempotencyKey: selection.operationKey,
    input,
    actionId: 'check_in',
  };
  const response = await f.kit.post(f.entry.headers, '/profile-checks', preflight);
  expect(response.status, await response.clone().text()).toBe(200);
  const start = ProfilePreflightResultSchema.parse(await response.json());
  if (start.step !== 'review') throw new Error(`Expected review: ${start.step}`);
  const attempt = start.request.attemptId;
  const request = await first<{ id: string }>(
    f.db,
    'SELECT id FROM profile_requests WHERE pass_id=?',
    [selection.passId],
  );
  if (!request) throw new Error('Missing request');
  const notice = await profileDecisionNotice(f.ctx, f.member.principal, request.id);
  await decideProfileRequest(
    f.ctx,
    f.member.principal,
    request.id,
    { operation: 'accept', expectedRevision: notice.revision, noticeDigest: notice.noticeDigest },
    key(),
  );
  const display = await f.kit.post(f.entry.headers, `/profile-checks/${attempt}/view`, {
    operation: 'open',
  });
  expect(display.status, await display.clone().text()).toBe(200);
  const view = StaffProfileViewSchema.parse(await display.json());
  if (view.step !== 'display') throw new Error('View unavailable');
  const outcome = await f.kit.post(f.entry.headers, `/profile-checks/${attempt}/outcome`, {
    receiptId: view.receiptId,
    outcome: 'matched',
    idempotencyKey: key(),
  });
  expect(outcome.status, await outcome.clone().text()).toBe(200);
  return { ...f, selection, approval, extra, input, preflight, attempt, scan, body, request };
}
