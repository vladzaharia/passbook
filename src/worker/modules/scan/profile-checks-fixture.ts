import { expect } from 'vitest';
import { ProfilePreflightResultSchema } from '../../../shared/contracts/scan-profile-checks.ts';
import { StaffProfileViewSchema } from '../../../shared/contracts/scan-profile-view.ts';
import { fixture } from './profile-checks-test-fixtures.ts';
import { key } from './test-kit.ts';
export async function reviewed(source?: Awaited<ReturnType<typeof fixture>>) {
  const f = source ?? (await fixture(true, true));
  const { kit, pass, scanner, body, preflight, decide } = f;
  const start = ProfilePreflightResultSchema.parse(await (await preflight()).json());
  if (start.step !== 'review') throw new Error('Review not opened');
  const attemptId = start.request.attemptId;
  await decide('accept');
  const result = await kit.post(scanner.headers, `/profile-checks/${attemptId}/view`, {
    operation: 'open',
  });
  expect(result.status).toBe(200);
  const display = StaffProfileViewSchema.parse(await result.json());
  if (display.step !== 'display') throw new Error('Private display refused');
  const receiptId = display.receiptId;
  const outcomeBody = { idempotencyKey: key(), receiptId, outcome: 'matched' };
  const outcome = (input = outcomeBody) =>
    kit.post(scanner.headers, `/profile-checks/${attemptId}/outcome`, input);
  const act = (input = body) =>
    kit.post(scanner.headers, '/actions', {
      ...input,
      continuation: attemptId,
      clientTs: kit.clock.now(),
    });
  return { ...f, attemptId, receiptId, outcomeBody, outcome, act, pass };
}
