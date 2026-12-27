import { expect } from 'vitest';
import { first } from '../../platform/db.ts';
import { approveReset, previewReset } from '../people/reset-approval.ts';
import type { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';

export async function finishTemporaryReset(
  f: Awaited<ReturnType<typeof fixture>>,
  decision: Response,
) {
  const result = await decision.json<{ step: string; invitationId: string }>();
  expect(result.step).toBe('reopen');
  const pending = await previewReset(f.ctx, f.owner.principal, f.request.id);
  expect(pending.invitationId).toBe(result.invitationId);
  await approveReset(
    f.ctx,
    f.owner.principal,
    f.request.id,
    {
      invitationId: pending.invitationId,
      expectedRevision: pending.revision,
      noticeDigest: pending.noticeDigest,
    },
    key(),
  );
  const viewResponse = await f.kit.post(f.scanner.headers, '/profile-desk/reset-view', {
    invitationId: result.invitationId,
  });
  expect(viewResponse.status, await viewResponse.clone().text()).toBe(200);
  const view = await viewResponse.json<{ step: string; receiptId: string }>();
  expect(view.step).toBe('display');
  const outcome = await f.kit.post(f.scanner.headers, '/profile-desk/reset-outcome', {
    invitationId: result.invitationId,
    receiptId: view.receiptId,
    outcome: 'matched',
    idempotencyKey: key(),
  });
  expect(outcome.status, await outcome.clone().text()).toBe(200);
  const answer = await outcome.json<{ continuation: string }>();
  const admission = await f.kit.post(f.scanner.headers, '/actions', {
    ...f.body,
    continuation: answer.continuation,
    clientTs: f.kit.clock.now(),
  });
  expect(admission.status, await admission.clone().text()).toBe(200);
  expect(
    await first(f.db, 'SELECT count(*) AS n FROM profile_decisions WHERE request_id=?', [
      f.request.id,
    ]),
  ).toEqual({ n: 0 });
}
