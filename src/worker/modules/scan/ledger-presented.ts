import type { AcceptedResult, PresentedCode } from '../../../shared/contracts/accepted-codes.ts';
import type { AssuranceFactor } from '../../../shared/contracts/assurance.ts';
import { classifyRollingRead } from '../../../shared/rolling-code.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { printCodeRef } from '../prints/codes.ts';
import { candidateCodes } from './accepted.ts';
import { cleanCode } from './codes.ts';
import type { ScanActor } from './guard.ts';
import type { Candidate } from './repo-lookup.ts';

/** How a pass was presented at the door: the factor, the PIN kind and whether nothing could check it. Never a value. */
export interface Presented {
  factor: AssuranceFactor;
  /** The kind the door read, for the ledger: a typed print code is `typed` where its factor stays `printed`. */
  code: PresentedCode;
  pinKind: 'staff' | 'personal' | null;
  unverified: boolean;
  /** The effective set the door held, from the candidate read; absent when unreadable. */
  accepted?: AcceptedResult;
}

/** The PIN kind a request carries: a staff PIN approval is `staff`; `pinKind` names a personal PIN. */
export const pinKindOf = (req: {
  approval?: unknown;
  pinKind?: Presented['pinKind'];
}): Presented['pinKind'] => req.pinKind ?? (req.approval ? 'staff' : null);

/**
 * Classifies a read by the factor the server credited (D4). A tag is by its assurance. A rolling code is
 * `rolling` only when its channel is a credential (`credentialAllowed`); a portal `W` read or one embedded in
 * other text counts as `static`. A ledger row only exists for a known pass, and a rolling read names a pass only
 * after the door verified it, so a failed read never gets here. Read offline it counts as `static`, and
 * `unverified` is set only on such a rolling-shaped read (D6). Null with no code.
 */
export async function presentedOf(
  ctx: ServiceContext,
  actor: ScanActor,
  input: { code?: string } | object,
  o: {
    unverified?: boolean | undefined;
    pinKind?: Presented['pinKind'];
    candidate?: Candidate | undefined;
  } = {},
): Promise<Presented | null> {
  const presented = await presentedKind(ctx, actor, input, o);
  const accepted = presented && o.candidate ? await candidateCodes(ctx, actor, o.candidate) : null;
  return presented && accepted ? { ...presented, accepted } : presented;
}

async function presentedKind(
  ctx: ServiceContext,
  actor: ScanActor,
  input: { code?: string } | object,
  o: { unverified?: boolean | undefined; pinKind?: Presented['pinKind'] },
): Promise<Presented | null> {
  const pinKind = o.pinKind ?? null;
  if (actor.tag)
    return {
      factor: actor.tag.assurance === 'secure' ? 'secure-nfc' : 'basic-nfc',
      code: actor.tag.assurance === 'secure' ? 'secure-nfc' : 'basic-nfc',
      pinKind,
      unverified: false,
    };
  const code = 'code' in input && typeof input.code === 'string' ? input.code : null;
  if (code === null) return null;
  const read = classifyRollingRead(code);
  if (read.kind === 'rolling') {
    const offline = o.unverified === true;
    return {
      factor: read.credentialAllowed && !offline ? 'rolling' : 'static',
      code: read.credentialAllowed && !offline ? 'live' : 'static',
      pinKind,
      unverified: offline,
    };
  }
  const printed = await printCodeRef(ctx.env, actor.orgId, actor.mode, cleanCode(code));
  return {
    factor: printed ? 'printed' : 'static',
    code: printed ? ('method' in input && input.method === 'manual' ? 'typed' : 'print') : 'static',
    pinKind,
    unverified: false,
  };
}
