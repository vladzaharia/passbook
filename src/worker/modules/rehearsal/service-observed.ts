import type { PracticeObserved } from '../../../shared/contracts/rehearsal.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { lessonStartedAt } from './repo.ts';
import {
  broadcastsSince,
  type ObservedRow,
  passActionsSince,
  rulesSince,
} from './repo-observed.ts';
import { gate } from './service-gate.ts';

type Reader = (
  db: D1Database,
  orgId: string,
  userId: string,
  since: number,
) => Promise<ObservedRow[]>;

const READERS: Record<string, Reader> = {
  'pass-action': passActionsSince,
  broadcast: broadcastsSince,
  'message-rule': rulesSince,
};

/** What each lesson may watch: only its own subject, never another feature's rows. */
const WATCHES: Record<string, readonly string[]> = {
  'manage-a-pass': ['pass-action'],
  'send-messages': ['broadcast', 'message-rule'],
};

/**
 * What the person did in Test since this lesson started, by their own hand. Nothing before the start
 * stamp counts, so a kept kit that was edited or messaged earlier never ticks a step.
 */
export async function observedSince(
  ctx: ServiceContext,
  auth: SessionAuth,
  orgId: string,
  lessonId: string,
  kind: string,
): Promise<PracticeObserved> {
  await gate(ctx, auth, orgId, lessonId);
  const read = READERS[kind];
  if (!read || !WATCHES[lessonId]?.includes(kind))
    throw new ValidationError('This lesson does not watch that.', [], 'PRACTICE_NOT_OBSERVED');
  const started = await lessonStartedAt(ctx.env.DB, auth.userId, lessonId);
  if (started?.startedAt == null) return { items: [] };
  return { items: await read(ctx.env.DB, orgId, auth.userId, started.startedAt) };
}
