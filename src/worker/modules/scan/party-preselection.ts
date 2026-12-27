import type { z } from 'zod';
import type {
  AdmissionConfirmationSchema,
  AdmissionPreview,
} from '../../../shared/contracts/scan-parties.ts';
import type { SessionAuth } from '../../platform/auth.ts';
import { ConflictError, ForbiddenError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { guestProof } from './repo-party-invites.ts';
import { partyOptions } from './repo-party-options.ts';
import {
  consentedGuests,
  revokePreselection,
  savePreselection,
} from './repo-party-preselection.ts';
import { preselectionTarget } from './repo-party-target.ts';

const invalid = () => new ConflictError('Choose the current entry again.', 'ADMISSION_CHANGED');

async function plan(ctx: ServiceContext, session: SessionAuth, input: AdmissionPreview) {
  if (session.userId !== input.expectedUserId) throw new ForbiddenError();
  const now = ctx.clock.now();
  const target = await preselectionTarget(ctx.env.DB, session, input, now);
  if (!target) throw invalid();
  const invite =
    input.role === 'guest'
      ? await guestProof(ctx.env.DB, input, await sha256Hex(input.code), now)
      : null;
  if (input.role === 'guest' && !invite) throw invalid();
  if (input.role === 'member' && input.guestApprovals.length && !target.allowanceId)
    throw invalid();
  const included = input.role === 'member' ? input.included : 0;
  const guests = input.role === 'member' ? input.guestApprovals : [];
  if (new Set(guests).size !== guests.length) throw invalid();
  const participants = await consentedGuests(ctx.env.DB, target, input, guests, now);
  if (
    participants.length !== guests.length ||
    new Set(participants.map((guest) => guest.userId)).size !== guests.length
  )
    throw invalid();
  if (input.role === 'member' && target.visitLimit < included + guests.length) throw invalid();
  if (
    included > 0 &&
    (!target.allowanceId || target.remaining < included || target.visitLimit < included)
  )
    throw invalid();
  if (
    target.places < 1 + included + participants.length ||
    target.arrivals < 1 + included + participants.length
  )
    throw invalid();
  const digest = await sha256Hex(JSON.stringify(['party-v1', input, target, participants]));
  return {
    target,
    invite,
    participants,
    view: {
      event: target.event,
      device: target.device,
      role: input.role,
      entrants: 1 + included + participants.length,
      included,
      remaining: included ? target.remaining - included : null,
      digest,
    },
  };
}

export async function previewAdmission(
  ctx: ServiceContext,
  session: SessionAuth,
  input: AdmissionPreview,
) {
  return (await plan(ctx, session, input)).view;
}

export async function confirmAdmission(
  ctx: ServiceContext,
  session: SessionAuth,
  input: z.infer<typeof AdmissionConfirmationSchema>,
) {
  const { target, view, participants, invite } = await plan(ctx, session, input.selection);
  if (view.digest !== input.digest) throw invalid();
  const now = ctx.clock.now();
  const expiresAt = Math.min(
    now + 60_000,
    target.closesAt,
    invite?.expiresAt ?? Infinity,
    ...participants.map((p) => p.expiresAt),
  );
  if (expiresAt <= now) throw invalid();
  const id = ctx.ids.id();
  await savePreselection(ctx, session, input.selection, target, participants, {
    id,
    expiresAt,
    digest: view.digest,
    invite,
  });
  return { id, expiresAt };
}

export async function cancelAdmission(ctx: ServiceContext, session: SessionAuth, id: string) {
  if (!(await revokePreselection(ctx, session, id))) throw invalid();
  return { ok: true as const };
}

export async function availableAdmissions(ctx: ServiceContext, session: SessionAuth) {
  return partyOptions(ctx, session);
}
