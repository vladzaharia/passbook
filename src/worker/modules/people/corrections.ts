import type {
  CorrectionReceipt,
  CorrectionReview,
  RequestCorrection,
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
import { correctionReceipt, fieldMask } from './correction-scope.ts';
import { assertBirthDate, sealedField } from './fields.ts';
import { privateProfileEnabled, requirePrivateProfile } from './profile-rollout.ts';
import type { ProfileAccess } from './repo-access.ts';
import { approvedReceipt, commitCorrection } from './repo-correction-commit.ts';
import {
  cancelCorrection,
  closeReview,
  correctionFor,
  createCorrection,
  type Proposal,
  type ReviewTarget,
  reviewTarget,
  setReviewer,
  subjectReview,
} from './repo-corrections.ts';

const DAY = 86_400_000;
const digest = (
  ctx: ServiceContext,
  p: Pick<ProfileAccess, 'id' | 'revision' | 'recoveryEpoch'>,
  date: string | undefined,
  mask: number,
) =>
  keyedDigest(
    ctx.env,
    'person.date.proposal',
    JSON.stringify(
      mask === 1
        ? [p.id, p.recoveryEpoch, p.revision, date]
        : [p.id, p.recoveryEpoch, p.revision, date, mask],
    ),
  );
const conflict = () =>
  new ConflictError(
    'Open the current correction request and try again.',
    'PROFILE_CORRECTION_CHANGED',
  );
const view = (item: Proposal, now: number, revision: number): CorrectionReceipt => ({
  ...correctionReceipt(item),
  state:
    (item.state === 'pending' || item.state === 'disputed') &&
    (item.expiresAt <= now || item.revision !== revision)
      ? 'expired'
      : item.state,
});
export async function currentCorrection(ctx: ServiceContext, session: SessionAuth) {
  const p = await profileAccess(ctx, session, true);
  const item = await correctionFor(ctx.env.DB, session, p, ctx.clock.now());
  return {
    etag: await profileETag(p),
    request: item ? view(item, ctx.clock.now(), p.revision) : null,
  };
}
export async function requestCorrection(
  ctx: ServiceContext,
  session: SessionAuth,
  { birthDate, importFields = [] }: RequestCorrection,
  ifMatch: string | undefined,
  key: string | undefined,
) {
  if (!key) throw new BadRequestError('Send an Idempotency-Key.', 'IDEMPOTENCY_KEY_REQUIRED');
  assertKeyNotReserved(key);
  const p = await profileAccess(ctx, session, true);
  if (birthDate !== undefined) assertBirthDate(birthDate, ctx.clock.now());
  const mask = fieldMask(birthDate === undefined ? importFields : ['birth_date', ...importFields]);
  if (!mask) throw new BadRequestError('Choose a detail to review.', 'PROFILE_EMPTY_EDIT');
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
      row.mask !== mask ||
      row.proposal !== (await digest(ctx, original, birthDate, mask))
    )
      throw conflict();
    return view(row, ctx.clock.now(), p.revision);
  };
  const previous = await find();
  if (previous) return previous;
  if ((await profileETag(p)) !== ifMatch) throw profileChanged();
  const proposal = await digest(ctx, p, birthDate, mask);
  if (mask !== 1) requirePrivateProfile(ctx, session.userId);
  const now = ctx.clock.now();
  await createCorrection(ctx.env.DB, session, p, now, {
    id: ctx.ids.id(),
    key: requestKey,
    proposal,
    mask,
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
  // The scanner reopens this same case before capture. A disabled import must
  // disappear there too, while legacy date-only cases omit the fields list.
  if (subject.request?.fields && !privateProfileEnabled(ctx, userId))
    return { ...subject, request: null };
  return subject;
}

async function reviewedFields(
  ctx: ServiceContext,
  target: ReviewTarget,
  input: Extract<CorrectionReview, { decision: 'approve' }>,
  now: number,
) {
  const { observedDate, observedFullName, observedAddress, observedMailingAddress } = input;
  const observed = [
    ['birth_date', 'primary', target.birthId, observedDate],
    ['full_name', 'primary', target.nameId, observedFullName],
    ['address', 'primary', target.addressId, observedAddress],
    ['mailing_address', 'mailing', target.mailingId, observedMailingAddress],
  ] as const;
  const selected = observed.filter(([, , , value]) => value !== undefined);
  if (fieldMask(selected.map(([field]) => field)) !== target.mask) throw conflict();
  if (target.mask !== 1 && input.source === 'attended_review') throw conflict();
  if (observedDate !== undefined) {
    assertBirthDate(observedDate, now);
    if (!target.birthId && target.mask === 1) throw conflict();
  }
  if ((await digest(ctx, target, observedDate, target.mask)) !== target.proposal) throw conflict();
  return Promise.all(
    selected.map(([field, slot, id, value]) =>
      sealedField(
        ctx,
        target,
        {
          field: field === 'mailing_address' ? 'address' : field,
          slot,
          fieldId: id ?? ctx.ids.id(),
          assurance: field === 'birth_date' ? 'verified' : 'self',
        },
        value,
      ),
    ),
  );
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
  if (target.mask !== 1) requirePrivateProfile(ctx, target.userId);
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
  if (input.evidenceExpiresAt <= now)
    throw new BadRequestError('Review current evidence.', 'PROFILE_PROOF_EXPIRED');
  const fields = await reviewedFields(ctx, target, input, now);
  const keyDigest = await keyedDigest(
    ctx.env,
    'person.correction',
    [caseId, target.reviewer].join('/'),
  );
  if (target.mask !== 1) requirePrivateProfile(ctx, target.userId);
  await commitCorrection(db, session, target, ctx.clock.now(), {
    fields,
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
