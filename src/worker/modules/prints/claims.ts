import { holderMayPrint, resolvePaper } from '../../../passkit/template/paper.ts';
import type { PrintClaim } from '../../../shared/contracts/print-claims.ts';
import { PRINT_CLAIM_COPY } from '../../../shared/copy/print-claims.ts';
import { revealToken } from '../../platform/capability-token.ts';
import { AppError, ConflictError, NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { holderChannels } from '../channels/gate.ts';
import { recordPassEvent } from '../events/record.ts';
import { guardLinkedOutlet } from '../passes/linked-delivery.ts';
import type { Pass } from '../passes/repo-map.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { assertPassSnapshot, capturePassSnapshot, type PassSnapshot } from '../public/snapshot.ts';
import { issueWalletOffer, listWalletOffers } from '../wallet-providers/offers.ts';
import { claimEligible } from './claim-eligible.ts';
import { notifyClaimed } from './claim-notice.ts';
import { queueClaimedRotate } from './claim-rotate.ts';
import { claimsEnabled } from './claims-switch.ts';
import { printCodeGlobalRef } from './codes.ts';
import { specDesignOf } from './pdf-spec.ts';
import * as repo from './repo.ts';
import * as claims from './repo-claims.ts';

const DAY_MS = 24 * 60 * 60_000;

/** A claim's grant works once, for ten minutes. */
export const CLAIM_GRANT_TTL_MS = 10 * 60_000;

const BASE = '/api/v1/public/print-claims';

/** The one answer for every refusal: an unknown code, a used one, a voided print and a template with `add` off read alike. */
export const claimRefused = () =>
  new NotFoundError(PRINT_CLAIM_COPY.refused, 'PRINT_CLAIM_REFUSED');

/**
 * The pass behind a grant, when it can still be offered: the checks the holder link makes (an active org, a
 * pass that is not removed, void, held back or mid-transfer, and its current generation).
 */
async function offerable(ctx: ServiceContext, passId: string): Promise<PassSnapshot | null> {
  const pass = await getPass(ctx.env.DB, passId);
  if (pass?.status !== 'active' || pass.removedAt !== null || pass.deletedAt !== null) return null;
  // A pass linked after its print was minted: the code and any grant stop working, as an unknown one.
  if ((await guardLinkedOutlet(ctx, pass, 'withhold')).linked) return null;
  try {
    return await capturePassSnapshot(ctx, pass);
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
}

/** The kill switch on, and a pass whose template draws a claim code (see `claimEligible`) with the paper channel on. */
async function mayClaim(ctx: ServiceContext, pass: Pass, printId: string): Promise<boolean> {
  if (!(await claimsEnabled(ctx))) return false;
  // The claim slot is the one the print was drawn under; whether the credential can be rotated is the pass's version now, the one a rotation runs against.
  // A version is only read under the template it belongs to: after an identity move the print's version is the old template's, so the pass's own pair stands in.
  const recorded = await claims.printTemplateVersion(ctx.env.DB, pass.orgId, printId);
  const moved =
    recorded !== null &&
    !(await claims.templateHasVersion(ctx.env.DB, pass.templateId, recorded)) &&
    (await claims.versionOfAnyTemplate(ctx.env.DB, pass.orgId, recorded));
  const printed = moved || recorded === null ? pass.templateVersion : recorded;
  const manifest = await repo.manifestOf(ctx.env.DB, pass.templateId, printed);
  const paper = resolvePaper(manifest?.paper);
  const eligible = await claimEligible(
    ctx,
    { templateId: pass.templateId, templateVersion: pass.templateVersion },
    { add: paper.add, holder: holderMayPrint(manifest) },
    specDesignOf(paper),
  );
  return eligible && (await holderChannels(ctx, pass)).holderPrint;
}

/**
 * Runs a claim step so every failure reads alike: an AppError after the lookup (a channel off, a pass that
 * changed) is logged under its own code and answered as the one refusal.
 */
export async function refusing<T>(ctx: ServiceContext, step: () => Promise<T>): Promise<T> {
  try {
    return await step();
  } catch (error) {
    if (
      !(error instanceof AppError) ||
      error.code === 'PRINT_CLAIM_REFUSED' ||
      error.code === 'PRINT_CLAIM_USED'
    )
      throw error;
    ctx.log.info('prints.claim_refused', { code: error.code });
    throw claimRefused();
  }
}

/**
 * Turns a printed code into a single-use grant and the wallet buttons that use it. The code is the
 * bearer: nothing here says why a code was refused, and the holder link is never returned.
 */
export async function claimPrint(ctx: ServiceContext, code: string): Promise<PrintClaim> {
  if (!(await claimsEnabled(ctx))) throw claimRefused();
  const ref = await printCodeGlobalRef(ctx.env, code);
  const print = ref ? await claims.claimablePrint(ctx.env.DB, ref) : null;
  const pass = print ? (await offerable(ctx, print.passId))?.pass : undefined;
  if (!print || !pass || !(await mayClaim(ctx, pass, print.id))) throw claimRefused();
  // A valid code whose claim is spent: the only refusal that says why, and only after every other check passed.
  if (print.claimedAt !== null) throw new ConflictError(PRINT_CLAIM_COPY.used, 'PRINT_CLAIM_USED');
  const { effective } = await holderChannels(ctx, pass);
  const google = (await listWalletOffers(ctx, pass.id, effective)).some(
    (o) => o.provider === 'google',
  );
  // A code that offers nothing stays unused rather than burnt.
  if (!effective.apple.on && !google) throw claimRefused();
  const now = ctx.clock.now();
  const grant = ctx.ids.token();
  const expiresAt = now + CLAIM_GRANT_TTL_MS;
  const won = await claims.claimWithGrant(ctx.env.DB, {
    id: ctx.ids.id(),
    printId: print.id,
    hash: await sha256Hex(grant),
    now,
    expiresAt,
  });
  if (!won) throw claimRefused();
  await recordPassEvent(ctx, {
    orgId: pass.orgId,
    passId: pass.id,
    mode: pass.mode,
    kind: 'print.claimed',
    actor: { type: 'holder', id: null },
    data: { printId: print.id },
  });
  ctx.log.info('prints.claimed', { orgId: pass.orgId, passId: pass.id, printId: print.id });
  ctx.waitUntil(notifyClaimed(ctx, pass));
  const buttons: PrintClaim['buttons'] = [
    ...(effective.apple.on
      ? [{ provider: 'apple' as const, href: `${BASE}/${grant}/pass.pkpass` }]
      : []),
    ...(google ? [{ provider: 'google' as const, href: `${BASE}/${grant}/google` }] : []),
  ];
  return { buttons, expiresAt };
}

/** The pinned pass a live grant points to, or the uniform refusal. Spending is a separate step, after the file is ready. */
export async function grantPass(ctx: ServiceContext, grant: string): Promise<PassSnapshot> {
  if (!(await claimsEnabled(ctx))) throw claimRefused();
  const passId = await claims.grantPassId(ctx.env.DB, await sha256Hex(grant), ctx.clock.now());
  const snapshot = passId ? await offerable(ctx, passId) : null;
  if (!snapshot) throw claimRefused();
  return snapshot;
}

/** Fences the response: the pass must still be what the grant pinned, or nothing is handed over. */
export const assertGrantSnapshot = assertPassSnapshot;

/** Spends the grant and marks it delivered in one write; a second use, a race, or an ended print is refused. */
export async function spendAndDeliver(ctx: ServiceContext, grant: string): Promise<void> {
  if (!(await claims.spendAndDeliver(ctx.env.DB, await sha256Hex(grant), ctx.clock.now())))
    throw claimRefused();
}

/** Spends the grant before an offer is issued: a caller that lost a race gets nothing. */
export async function spendGrant(ctx: ServiceContext, grant: string): Promise<void> {
  if (!(await claims.spendGrant(ctx.env.DB, await sha256Hex(grant), ctx.clock.now())))
    throw claimRefused();
}

/**
 * Records that the grant's link went out: the print's credential is on a phone from here. When the print ended
 * while the offer was issued, the delivery is still recorded, the credential rotation is queued, and nothing is served.
 */
export async function markDelivered(ctx: ServiceContext, grant: string): Promise<void> {
  const hash = await sha256Hex(grant);
  const now = ctx.clock.now();
  if (await claims.markDelivered(ctx.env.DB, hash, now)) return;
  await claims.markDeliveredLate(ctx.env.DB, hash, now);
  const print = await claims.grantPrint(ctx.env.DB, hash);
  if (print) await queueClaimedRotate(ctx, print.orgId, print.passId, print.printId);
  else ctx.log.error('prints.claim_late_unrotated', { code: 'PRINT_CLAIM_LATE_NO_PRINT' });
  throw claimRefused();
}

/** The Google save link for a grant's pass. The holder link is revealed here and goes no further than the offer. */
export async function googleLocation(ctx: ServiceContext, pass: Pass): Promise<string> {
  const token = await revealToken(ctx.env, 'pass', pass.id, pass.orgId, pass.downloadToken);
  return issueWalletOffer(ctx, token, 'google');
}

/** Daily: drops the grants that expired or were spent, and delivered ones whose print ended a day ago. A claim stays marked on its active print. */
export async function purgeClaimGrants(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  const removed =
    (await claims.purgeGrants(ctx.env.DB, now - CLAIM_GRANT_TTL_MS)) +
    (await claims.purgeEndedDelivered(ctx.env.DB, now - DAY_MS));
  if (removed > 0) ctx.log.info('prints.claim_grants_purged', { removed });
}
