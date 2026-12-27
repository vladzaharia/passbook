import type {
  CorrectionReceipt,
  CorrectionReview,
} from '../../../shared/contracts/person-corrections.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { keyedDigest } from '../../platform/crypto.ts';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} from '../../platform/errors.ts';
import { assertKeyNotReserved } from '../../platform/idempotency.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileAccess, profileChanged, profileETag } from './access.ts';
import { assertBirthDate, sealedField } from './fields.ts';
import type { ProfileAccess } from './repo-access.ts';
import { approvedReceipt, commitCorrection } from './repo-correction-commit.ts';
import {
  cancelCorrection,
  closeReview,
  correctionFor,
  createCorrection,
  type Proposal,
  reviewTarget,
  setReviewer,
  subjectReview,
} from './repo-corrections.ts';

const DAY = 86_400_000;
const digest = (
  ctx: ServiceContext,
  p: Pick<ProfileAccess, 'id' | 'revision' | 'recoveryEpoch'>,
  date: string,
) =>
  keyedDigest(
    ctx.env,
    'person.date.proposal',
    JSON.stringify([p.id, p.recoveryEpoch, p.revision, date]),
  );
const conflict = () =>
  new ConflictError(
    'Open the current correction request and try again.',
    'PROFILE_CORRECTION_CHANGED',
  );
const view = (item: Proposal, now: number, revision: number): CorrectionReceipt => ({
  caseId: item.caseId,
  state:
    (item.state === 'pending' || item.state === 'disputed') &&
    (item.expiresAt <= now || item.revision !== revision)
      ? 'expired'
      : item.state,
  createdAt: item.createdAt,
  expiresAt: item.expiresAt,
});
export async function currentCorrection(ctx: ServiceContext, session: SessionAuth) {
  const p = await profileAccess(ctx, session, true);
  const item = await correctionFor(ctx.env.DB, session, p, ctx.clock.now());
  return { request: item ? view(item, ctx.clock.now(), p.revision) : null };
}
export async function requestCorrection(
  ctx: ServiceContext,
  session: SessionAuth,
  birthDate: string,
  ifMatch: string | undefined,
  key: string | undefined,
) {
  if (!key) throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
  assertKeyNotReserved(key);
  const p = await profileAccess(ctx, session, true);
  assertBirthDate(birthDate, ctx.clock.now());
  const requestKey = await keyedDigest(
    ctx.env,
    'person.correct.retry',
    JSON.stringify([p.id, key]),
  );
  const find = async () => {
    const row = await correctionFor(ctx.env.DB, session, p, ctx.clock.now(), requestKey);
    if (!row) return null;
    const original = { ...p, revision: row.revision };
    if (
      (await profileETag(original)) !== ifMatch ||
      row.proposal !== (await digest(ctx, original, birthDate))
    )
      throw conflict();
    return view(row, ctx.clock.now(), p.revision);
  };
  const previous = await find();
  if (previous) return previous;
  if ((await profileETag(p)) !== ifMatch) throw profileChanged();
  const proposal = await digest(ctx, p, birthDate);
  const now = ctx.clock.now();
  await createCorrection(ctx.env.DB, session, p, now, {
    id: ctx.ids.id(),
    key: requestKey,
    proposal,
    expires: now + 7 * DAY,
  });
  const item = await find();
  if (!item) throw conflict();
  return item;
}
export async function withdrawCorrection(ctx: ServiceContext, session: SessionAuth, id: string) {
  const p = await profileAccess(ctx, session, true);
  const item = await cancelCorrection(ctx.env.DB, session, p, ctx.clock.now(), id);
  if (!item) throw conflict();
  return item;
}
function requireAdmin(session: SessionAuth) {
  if (!session.roles.includes('admin')) throw new ForbiddenError();
}
export async function designateReviewer(
  ctx: ServiceContext,
  session: SessionAuth,
  userId: string,
  active: boolean,
) {
  requireAdmin(session);
  if (userId === session.userId) throw new ForbiddenError();
  const now = ctx.clock.now();
  const saved = await setReviewer(ctx.env.DB, session, userId, now, active ? now + 90 * DAY : null);
  if (!saved) throw conflict();
  return { active };
}
export async function reviewSubject(ctx: ServiceContext, session: SessionAuth, userId: string) {
  requireAdmin(session);
  const subject = await subjectReview(ctx.env.DB, session, userId, ctx.clock.now());
  if (!subject) throw new NotFoundError();
  return subject;
}

export async function reviewCorrection(
  ctx: ServiceContext,
  session: SessionAuth,
  caseId: string,
  input: CorrectionReview,
) {
  requireAdmin(session);
  const db = ctx.env.DB;
  const review = await keyedDigest(
    ctx.env,
    'person.review.request',
    JSON.stringify([caseId, session.userId, input]),
  );
  const previous = () => approvedReceipt(db, session, caseId, ctx.clock.now(), review);
  const target = await reviewTarget(db, session, caseId, ctx.clock.now());
  if (!target) {
    const receipt = await previous();
    if (receipt) return receipt;
    throw new NotFoundError();
  }
  if (input.expectedUserId !== target.userId || input.expectedRevision !== target.revision)
    throw conflict();
  if (input.decision !== 'approve') {
    if (input.decision === 'dispute' && target.stage === 'disputed') throw conflict();
    const receipt = await closeReview(
      db,
      session,
      target,
      ctx.clock.now(),
      input.decision === 'dispute',
    );
    if (!receipt) throw conflict();
    return receipt;
  }
  const now = ctx.clock.now();
  assertBirthDate(input.observedDate, now);
  if (input.evidenceExpiresAt <= now)
    throw new BadRequestError('Review current evidence.', 'PROFILE_PROOF_EXPIRED');
  if ((await digest(ctx, target, input.observedDate)) !== target.proposal) throw conflict();
  const field = await sealedField(
    ctx,
    target,
    { field: 'birth_date', slot: 'primary', fieldId: target.fieldId, assurance: 'verified' },
    input.observedDate,
  );
  const keyDigest = await keyedDigest(
    ctx.env,
    'person.correction',
    [caseId, target.reviewer].join('/'),
  );
  await commitCorrection(db, session, target, ctx.clock.now(), {
    field,
    writeId: ctx.ids.id(),
    keyDigest,
    requestDigest: review,
    source: input.source,
    until: Math.min(input.evidenceExpiresAt, now + 365 * DAY),
  });
  const receipt = await previous();
  if (!receipt) throw conflict();
  return receipt;
}
