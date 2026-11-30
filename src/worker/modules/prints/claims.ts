import { holderMayPrint, resolvePaper } from '../../../passkit/template/paper.ts';
import type { PrintClaim } from '../../../shared/contracts/print-claims.ts';
import { PRINT_CLAIM_COPY } from '../../../shared/copy/print-claims.ts';
import { revealToken } from '../../platform/capability-token.ts';
import { NotFoundError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { holderChannels } from '../channels/gate.ts';
import { recordPassEvent } from '../events/record.ts';
import type { Pass } from '../passes/repo-map.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { issueWalletOffer, listWalletOffers } from '../wallet-providers/offers.ts';
import { printCodeGlobalRef } from './codes.ts';
import * as repo from './repo.ts';
import * as claims from './repo-claims.ts';

/** A claim's grant works once, for ten minutes. */
export const CLAIM_GRANT_TTL_MS = 10 * 60_000;

const BASE = '/api/v1/public/print-claims';

/** The one answer for every refusal: an unknown code, a used one, a voided print and a template with `add` off read alike. */
export const claimRefused = () =>
  new NotFoundError(PRINT_CLAIM_COPY.refused, 'PRINT_CLAIM_REFUSED');

/** The pass behind a grant, when it can still be offered: not voided, removed or held back. */
async function offerable(ctx: ServiceContext, passId: string): Promise<Pass | null> {
  const pass = await getPass(ctx.env.DB, passId);
  if (pass?.status !== 'active' || pass.deletedAt !== null || pass.testDataQuarantined) return null;
  return pass;
}

/** `paper.add` on for the print's template version, a holder-printable kind, and the paper channel on. */
async function mayClaim(ctx: ServiceContext, pass: Pass): Promise<boolean> {
  const manifest = await repo.manifestOf(ctx.env.DB, pass.templateId, pass.templateVersion);
  if (resolvePaper(manifest?.paper).add !== true || !holderMayPrint(manifest)) return false;
  return (await holderChannels(ctx, pass)).holderPrint;
}

/**
 * Turns a printed code into a single-use grant and the wallet buttons that use it. The code is the
 * bearer: nothing here says why a code was refused, and the holder link is never returned.
 */
export async function claimPrint(ctx: ServiceContext, code: string): Promise<PrintClaim> {
  const ref = await printCodeGlobalRef(ctx.env, code);
  const print = ref ? await claims.claimablePrint(ctx.env.DB, ref) : null;
  const pass = print ? await offerable(ctx, print.passId) : null;
  if (!print || !pass || !(await mayClaim(ctx, pass))) throw claimRefused();
  const { effective } = await holderChannels(ctx, pass);
  const google = (await listWalletOffers(ctx, pass.id, effective)).some(
    (o) => o.provider === 'google',
  );
  // A code that offers nothing stays unused rather than burnt.
  if (!effective.apple.on && !google) throw claimRefused();
  const now = ctx.clock.now();
  if (!(await claims.markClaimed(ctx.env.DB, print.id, now))) throw claimRefused();
  const grant = ctx.ids.token();
  const expiresAt = now + CLAIM_GRANT_TTL_MS;
  try {
    await claims.insertGrant(ctx.env.DB, {
      id: ctx.ids.id(),
      printId: print.id,
      hash: await sha256Hex(grant),
      now,
      expiresAt,
    });
  } catch (error) {
    await claims.unmarkClaimed(ctx.env.DB, print.id, now);
    throw error;
  }
  await recordPassEvent(ctx, {
    orgId: pass.orgId,
    passId: pass.id,
    mode: pass.mode,
    kind: 'print.claimed',
    actor: { type: 'holder', id: null },
    data: { printId: print.id },
  });
  ctx.log.info('prints.claimed', { orgId: pass.orgId, passId: pass.id, printId: print.id });
  const buttons: PrintClaim['buttons'] = [
    ...(effective.apple.on
      ? [{ provider: 'apple' as const, href: `${BASE}/${grant}/pass.pkpass` }]
      : []),
    ...(google ? [{ provider: 'google' as const, href: `${BASE}/${grant}/google` }] : []),
  ];
  return { buttons, expiresAt };
}

/** The pass a live grant points to, or the uniform refusal. Spending is a separate step, after the file is ready. */
export async function grantPass(ctx: ServiceContext, grant: string): Promise<Pass> {
  const passId = await claims.grantPassId(ctx.env.DB, await sha256Hex(grant), ctx.clock.now());
  const pass = passId ? await offerable(ctx, passId) : null;
  if (!pass) throw claimRefused();
  return pass;
}

/** Spends the grant; a second use, or one that raced, is refused. */
export async function spendGrant(ctx: ServiceContext, grant: string): Promise<void> {
  if (!(await claims.spendGrant(ctx.env.DB, await sha256Hex(grant), ctx.clock.now())))
    throw claimRefused();
}

/** The Google save link for a grant's pass. The holder link is revealed here and goes no further than the offer. */
export async function googleLocation(ctx: ServiceContext, pass: Pass): Promise<string> {
  const token = await revealToken(ctx.env, 'pass', pass.id, pass.orgId, pass.downloadToken);
  return issueWalletOffer(ctx, token, 'google');
}
