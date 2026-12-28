import { derivedHmacKey } from '../../platform/crypto.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import { sha256Hex, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { profileEnabledForScanner } from '../people/profile-rollout.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { minimumFor } from './badge-level.ts';
import { helpAvailable } from './help-available.ts';
import { requireApprovalsReach } from './help-gate.ts';
import { sessionMinimum } from './help-level.ts';
import { helpError, ringHelp } from './help-raise-errors.ts';
import { reachableResponders } from './help-reach.ts';
import { cancelHelp } from './help-resolve.ts';
import { profileActorDigest, requireProfileScanner } from './profile-scanner.ts';
import { pushHelp } from './push.ts';
import { helpById, helpOf } from './repo-help.ts';
import {
  cancelReferralWrite,
  dispatchReferral,
  insertReferral,
  type Referral,
  referralByAttempt,
  referralByHash,
} from './repo-profile-referral.ts';
import { viewAttempt } from './repo-profile-view.ts';

const missing = () =>
  new NotFoundError('This referral is unavailable.', 'PROFILE_REFERRAL_UNAVAILABLE');
const referralConflict = () =>
  new ConflictError('This referral was already used.', 'PROFILE_REFERRAL_CONFLICT');
async function locatorFor(ctx: ServiceContext, actor: ScanActor, id: string, digest: string) {
  const key = await derivedHmacKey(ctx.env, 'profile-help-referral.v1');
  const payload = new TextEncoder().encode(JSON.stringify([actor.orgId, actor.mode, id, digest]));
  return toBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, payload)));
}
function scanner(actor: ScanActor) {
  const device = requireProfileScanner(actor);
  if (actor.mode !== 'test' || actor.principal !== 'scanner') throw missing();
  return device;
}
export async function prepareProfileReferral(
  ctx: ServiceContext,
  actor: ScanActor,
  attemptId: string,
  mintKey: string,
) {
  const device = scanner(actor);
  if (
    !profileEnabledForScanner(ctx, 'prompts', actor) ||
    !profileEnabledForScanner(ctx, 'views', actor)
  )
    throw missing();
  const now = ctx.clock.now();
  const [attempt, digest, prior] = await Promise.all([
    viewAttempt(ctx.env.DB, actor, attemptId),
    profileActorDigest(actor),
    referralByAttempt(ctx.env.DB, actor, attemptId),
  ]);
  if (
    !attempt ||
    attempt.actorDigest !== digest ||
    !['waiting', 'closed'].includes(attempt.state) ||
    attempt.expiresAt <= now
  )
    throw missing();
  if (prior) {
    if (prior.mintKey !== mintKey) throw referralConflict();
    if (prior.state !== 'open' || prior.expiresAt <= now || prior.actorDigest !== digest)
      throw missing();
    const dispatchRef = await locatorFor(ctx, actor, prior.id, digest);
    if ((await sha256Hex(dispatchRef)) !== prior.locatorHash) throw missing();
    return { dispatchRef, expiresAt: prior.expiresAt };
  }
  const id = ctx.ids.id();
  const dispatchRef = await locatorFor(ctx, actor, id, digest);
  const locatorHash = await sha256Hex(dispatchRef);
  const r: Referral = {
    id,
    passId: attempt.passId,
    attemptId,
    scannerId: device.scannerId,
    sessionId: device.sessionId,
    staffId: actor.staff?.id ?? null,
    staffRole: actor.role,
    actorDigest: digest,
    locatorHash,
    mintKey,
    state: 'open',
    createdAt: now,
    expiresAt: Math.min(now + 90000, attempt.expiresAt),
    exchangeKey: null,
    helpId: null,
    consumedAt: null,
    needsLevel: null,
  };
  try {
    await insertReferral(ctx, actor, r);
  } catch (error) {
    if (classifyD1Error(error)?.kind !== 'unique') throw error;
    const winner = await referralByAttempt(ctx.env.DB, actor, attemptId);
    if (
      !winner ||
      winner.mintKey !== mintKey ||
      winner.actorDigest !== digest ||
      winner.state !== 'open' ||
      winner.expiresAt <= ctx.clock.now()
    )
      throw referralConflict();
    return {
      dispatchRef: await locatorFor(ctx, actor, winner.id, digest),
      expiresAt: winner.expiresAt,
    };
  }
  return { dispatchRef, expiresAt: r.expiresAt };
}
async function getReferral(ctx: ServiceContext, actor: ScanActor, dispatchRef: string) {
  scanner(actor);
  const [r, digest] = await Promise.all([
    referralByHash(ctx.env.DB, actor, await sha256Hex(dispatchRef)),
    profileActorDigest(actor),
  ]);
  if (!r || r.actorDigest !== digest || r.staffId !== (actor.staff?.id ?? null)) throw missing();
  return r;
}
async function receipt(ctx: ServiceContext, actor: ScanActor, r: Referral, responders: number) {
  if (!r.helpId || !r.needsLevel) throw missing();
  const row = await helpById(ctx.env.DB, actor.orgId, actor.mode, r.helpId);
  if (!row) throw missing();
  const reachable = await reachableResponders(ctx, {
    orgId: actor.orgId,
    mode: actor.mode,
    sessionId: r.sessionId,
    requesterScannerId: r.scannerId,
    requesterStaffId: r.staffId,
    needs: 'manager',
    needsLevel: r.needsLevel,
  });
  return { request: helpOf(row), responders, needsLevel: r.needsLevel, reachable: reachable > 0 };
}
export async function exchangeProfileReferral(
  ctx: ServiceContext,
  actor: ScanActor,
  dispatchRef: string,
  key: string,
) {
  const r = await getReferral(ctx, actor, dispatchRef);
  if (r.state === 'used') {
    if (r.exchangeKey !== key) throw referralConflict();
    return receipt(ctx, actor, r, 0);
  }
  if (r.state !== 'open' || r.expiresAt <= ctx.clock.now()) throw missing();
  if (
    !profileEnabledForScanner(ctx, 'prompts', actor) ||
    !profileEnabledForScanner(ctx, 'views', actor)
  )
    throw missing();
  if (!(await helpAvailable(ctx, actor)))
    throw helpError('HELP_FORBIDDEN', 'No manager can be called here.');
  await requireApprovalsReach(ctx, actor);
  const { policy } = await readBadgePolicy(ctx, actor.orgId);
  const needsLevel = minimumFor('networkedApprove', policy, sessionMinimum(actor));
  const helpId = ctx.ids.id();
  try {
    await dispatchReferral(ctx, actor, r, key, helpId, needsLevel);
  } catch (error) {
    if (!(error instanceof ConflictError)) throw error;
    const winner = await getReferral(ctx, actor, dispatchRef);
    if (winner.state !== 'used' || winner.exchangeKey !== key) throw error;
    return receipt(ctx, actor, winner, 0);
  }
  const used = await getReferral(ctx, actor, dispatchRef);
  if (used.state !== 'used' || !used.helpId) throw missing();
  const help = await helpById(ctx.env.DB, actor.orgId, actor.mode, used.helpId);
  if (!help) throw missing();
  ctx.log.info('scan.help.raised', { orgId: actor.orgId, code: 'scanner_help' });
  const responders = await ringHelp(
    ctx,
    actor,
    { sessionId: r.sessionId },
    { id: used.helpId, expiresAt: help.expires_at, level: help.level },
  );
  ctx.waitUntil(
    pushHelp(
      ctx,
      { orgId: actor.orgId, mode: actor.mode, sessionId: r.sessionId, scannerId: r.scannerId },
      used.helpId,
    ),
  );
  return receipt(ctx, actor, used, responders);
}
async function cancelDispatched(ctx: ServiceContext, actor: ScanActor, r: Referral) {
  if (!r.helpId) throw missing();
  const row = await helpById(ctx.env.DB, actor.orgId, actor.mode, r.helpId);
  if (!row) throw missing();
  if (['open', 'claimed'].includes(row.state) && row.expires_at > ctx.clock.now()) {
    try {
      await cancelHelp(ctx, actor, r.helpId);
    } catch (error) {
      const latest = await helpById(ctx.env.DB, actor.orgId, actor.mode, r.helpId);
      if (
        !latest ||
        (['open', 'claimed'].includes(latest.state) && latest.expires_at > ctx.clock.now())
      )
        throw error;
    }
  }
  return { cancelled: true as const };
}
export async function cancelProfileReferral(
  ctx: ServiceContext,
  actor: ScanActor,
  dispatchRef: string,
) {
  const r = await getReferral(ctx, actor, dispatchRef);
  if (r.state === 'cancelled') return { cancelled: true as const };
  if (r.state === 'used') return cancelDispatched(ctx, actor, r);
  try {
    await cancelReferralWrite(ctx, actor, r);
  } catch (error) {
    if (error instanceof ConflictError) {
      const winner = await getReferral(ctx, actor, dispatchRef);
      if (winner.state === 'cancelled') return { cancelled: true as const };
      if (winner.state === 'used') return cancelDispatched(ctx, actor, winner);
    }
    throw error;
  }
  return { cancelled: true as const };
}
