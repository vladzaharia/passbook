import type { AssuranceFactor } from '../../../shared/contracts/assurance.ts';
import { classifyRollingRead } from '../../../shared/rolling-code.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { printCodeRef } from '../prints/codes.ts';
import { cleanCode } from './codes.ts';
import type { ScanActor } from './guard.ts';

/** How a pass was presented at the door: the factor, the PIN kind and whether nothing could check it. Never a value. */
export interface Presented {
  factor: AssuranceFactor;
  pinKind: 'staff' | 'personal' | null;
  unverified: boolean;
}

/** The PIN kind a request carries: a staff PIN approval is `staff`; `pinKind` names a personal PIN. */
export const pinKindOf = (req: {
  approval?: unknown;
  pinKind?: Presented['pinKind'];
}): Presented['pinKind'] => req.pinKind ?? (req.approval ? 'staff' : null);

/**
 * Classifies a read by what the server saw (D4). A tag is by its assurance; a rolling code is `rolling`
 * only when verified here: read offline it counts as `static`, unverified (D6). Null with no code.
 */
export async function presentedOf(
  ctx: ServiceContext,
  actor: ScanActor,
  input: { code?: string } | object,
  o: { unverified?: boolean | undefined; pinKind?: Presented['pinKind'] } = {},
): Promise<Presented | null> {
  const unverified = o.unverified === true;
  const pinKind = o.pinKind ?? null;
  if (actor.tag)
    return {
      factor: actor.tag.assurance === 'secure' ? 'secure-nfc' : 'basic-nfc',
      pinKind,
      unverified,
    };
  const code = 'code' in input && typeof input.code === 'string' ? input.code : null;
  if (code === null) return null;
  if (classifyRollingRead(code).kind === 'rolling')
    return { factor: unverified ? 'static' : 'rolling', pinKind, unverified };
  const printed = await printCodeRef(ctx.env, actor.orgId, actor.mode, cleanCode(code));
  return { factor: printed ? 'printed' : 'static', pinKind, unverified };
}
