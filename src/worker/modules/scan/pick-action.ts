import type { ResolvedScanAction, ResolvedScanManifest } from '../../../shared/scan-defaults.ts';
import type { ScanActor } from './actor.ts';
import type { Found } from './resolve.ts';

/** The scanner's default action, else the template's first. */
export function defaultAction(
  actor: ScanActor,
  scan: ResolvedScanManifest,
): ResolvedScanAction | null {
  const wanted = actor.settings.defaultActionId;
  return scan.actions.find((a) => a.id === wanted) ?? scan.actions[0] ?? null;
}

/** A named tap-out of a voided or ended pass (OC4): the desk's Check out, which has no action to name. */
const tapsOut = (actor: ScanActor, req: PickReq, found: Found): boolean =>
  found.inactive !== undefined && (req.direction ?? actor.settings.direction) === 'out';

/**
 * Which action this request runs: named, the scanner's default, or `choose` for the desk. A tap-out
 * (`exit`) never waits for a choice: it runs the check-in action.
 */
function pickAction(
  actor: ScanActor,
  scan: ResolvedScanManifest,
  id: string,
  exit = false,
): ResolvedScanAction | 'choose' | undefined {
  if (id === 'auto') {
    if (exit) return scan.actions.find((a) => a.kind === 'check_in');
    return actor.settings.flow === 'choose' ? 'choose' : (defaultAction(actor, scan) ?? undefined);
  }
  return scan.actions.find((a) => a.id === id);
}

export type PickReq = { actionId: string; direction?: 'in' | 'out' | undefined };

/** The action this request runs on this Found. */
export const pickFor = (actor: ScanActor, found: Found, req: PickReq) =>
  pickAction(actor, found.scan, req.actionId, tapsOut(actor, req, found));
