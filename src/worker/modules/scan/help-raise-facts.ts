import type { z } from 'zod';
import type { ScanReason } from '../../../shared/contracts/scan.ts';
import type { ScanActRequestSchema, ScanCodeInput } from '../../../shared/contracts/scan-act.ts';
import type { ScanHelpRaise } from '../../../shared/contracts/scan-help.ts';
import { isKioskRole } from '../../../shared/scan-roles.ts';
import { ValidationError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { kioskSettingsOf } from '../kiosk/lookup-gate.ts';
import { type ActRequestInput, requestHashOf } from './act-claim.ts';
import { localDay } from './counts.ts';
import { policyActor } from './dto.ts';
import type { ScanActor } from './guard.ts';
import { helpError } from './help-raise-errors.ts';
import { isOverridable, undoWindowMinutes } from './outcome.ts';
import { helpScan, newerOwnScan } from './repo-help.ts';
import { resolveOutcome } from './resolve-outcome.ts';
import { deskMayApprove, overridePolicyKind, scanPolicy } from './rules.ts';

/** The act a kiosk's admit grant is for: its own held scan, overridden for that pass. */
export const admitAct = (passId: string, heldScanId: string): ActRequestInput => ({
  idempotencyKey: heldScanId,
  clientTs: 0,
  actionId: 'auto',
  overrideOf: heldScanId,
  input: { passId, method: 'nfc' },
});

/** What a request asks, re-derived on the server from the act, the undo or the scan it names. */
export interface HelpFacts {
  needs: 'manager' | 'desk';
  requestHash: string | null;
  passId: string | null;
  templateId: string | null;
  scanId: string | null;
  reasonCode: string | null;
  actionId: string | null;
  actionKind: string | null;
  amount: number | null;
  max: number | null;
}

const NONE: HelpFacts = {
  needs: 'desk',
  requestHash: null,
  passId: null,
  templateId: null,
  scanId: null,
  reasonCode: null,
  actionId: null,
  actionKind: null,
  amount: null,
  max: null,
};

const OVERRIDE_KIND = {
  let_in_again: 'let_in_again',
  cooldown: 'cooldown_override',
  capacity: 'capacity_override',
  access: 'access_override',
  tag_confirm: 'tag_confirm',
} as const;

const notFound = () => helpError('HELP_NOT_NEEDED', 'That scan is not here. Scan again.');
const MANAGER_ONLY = new Set(['cooldown_override', 'access_override', 'tag_confirm', 'undo']);

/** A tag type that asks for a Manager is never answered by a Desk, whatever the session lets Desks approve. */
export function needsOf(kind: string, actor: ScanActor, action: { kind: string }, overMax = false) {
  if (MANAGER_ONLY.has(kind) || action.kind === 'set' || actor.tag?.confirm === 'manager')
    return 'manager';
  return deskMayApprove(actor.settings, action, overMax) ? 'desk' : 'manager';
}

/** A kiosk's remote approval is answered by the stricter of the session's rule and the kiosk's own override role. */
function admitNeeds(kind: string, actor: ScanActor): 'manager' | 'desk' {
  const own = needsOf(kind, actor, { kind: 'check_in' });
  return kioskSettingsOf(actor)?.kioskOverrideRole === 'manager' ? 'manager' : own;
}

type ActBody = z.infer<typeof ScanActRequestSchema>;

function codeInput(act: ActBody): ScanCodeInput {
  const input = act.input;
  if (!('tag' in input)) return input;
  if (!input.passId) throw new ValidationError('Scan the pass again.', []);
  return { passId: input.passId, method: 'nfc' };
}

async function actFacts(ctx: ServiceContext, actor: ScanActor, act: ActBody): Promise<HelpFacts> {
  const input = codeInput(act);
  // Raw on purpose: a help request describes the read as the door saw it, so no practice print alias.
  const { outcome } = await resolveOutcome(ctx, actor, {
    idempotencyKey: act.idempotencyKey,
    clientTs: act.clientTs,
    input,
    ...(act.dayStart === undefined ? {} : { dayStart: act.dayStart }),
  });
  const wanted = act.actionId === 'auto' ? outcome.action?.id : act.actionId;
  const action = outcome.card?.actions.find((a) => a.id === wanted);
  if (!outcome.card || !action) throw notFound();
  if (action.lock === 'role') throw helpError('HELP_FORBIDDEN', 'Nobody can approve this here.');
  // An act that overrides a held scan needs what that override needs, not what a plain act does.
  const held = act.overrideOf
    ? await helpScan(ctx.env.DB, actor.orgId, actor.mode, act.overrideOf)
    : null;
  if (act.overrideOf && !held) throw notFound();
  const max = action.amount && 'max' in action.amount ? action.amount.max : null;
  const amount = act.amount ?? null;
  const overMax = max !== null && amount !== null && amount > max;
  if (!held && action.lock === null && !(overMax && actor.role !== 'manager'))
    throw helpError('HELP_NOT_NEEDED', 'This needs no approval.');
  return {
    ...NONE,
    needs: needsOf(
      held ? overridePolicyKind(held.reason, held.outcome) : 'act',
      actor,
      action,
      overMax,
    ),
    requestHash: await requestHashOf({ ...act, approval: undefined, input }),
    passId: outcome.card.passId,
    templateId: outcome.card.template.id,
    reasonCode: outcome.reason,
    actionId: action.id,
    actionKind: action.kind,
    amount,
    max,
  };
}

async function scanFacts(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ScanHelpRaise,
  scanId: string,
): Promise<HelpFacts> {
  // A kiosk names its own scan by the id it sent; no other device's scan is reachable (K-D18).
  const own = isKioskRole(actor.scanner?.deviceRole) ? { actorKey: actor.actorKey } : undefined;
  const scan = await helpScan(ctx.env.DB, actor.orgId, actor.mode, scanId, own);
  if (!scan) throw notFound();
  const base = {
    ...NONE,
    // A refused static code of a rolling pass names no pass (BL12b).
    passId: scan.reason === 'rolling_static' ? null : scan.pass_id,
    templateId: scan.reason === 'rolling_static' ? null : scan.template_id,
    scanId: scan.id,
    reasonCode: scan.reason,
    requestHash: await sha256Hex(JSON.stringify([scan.id, req.topic])),
  };
  if (req.topic === 'approve_as_review') {
    // Only the person named on an Approve as, from their own binding, can say "not me".
    if (!actor.staff || scan.approved_for !== actor.staff.id)
      throw helpError('HELP_FORBIDDEN', 'Only the person named can ask for this review.');
    return { ...base, needs: 'manager' };
  }
  if (req.kind === 'help') return { ...base, needs: 'desk' };
  const now = ctx.clock.now();
  let kind: string;
  let verdict: ReturnType<typeof scanPolicy>;
  if (req.topic === 'undo') {
    kind = 'undo';
    verdict = scanPolicy(policyActor(actor), {
      kind: 'undo',
      now,
      undoWindowMinutes: await undoWindowMinutes(ctx),
      scan: {
        actorKey: scan.actor_key,
        staffId: scan.staff_id,
        apiKeyId: scan.api_key_id,
        at: scan.at,
        sameScannerToday:
          scan.scanner_id === actor.scanner?.id &&
          localDay(scan.at, actor.timeZone) === localDay(now, actor.timeZone),
      },
    });
  } else {
    // A kiosk's admit overrides its own held scan, by what that scan was held for (K-D18).
    const admit = req.topic === 'kiosk_admit';
    const wanted = admit
      ? overridePolicyKind(scan.reason, scan.outcome)
      : OVERRIDE_KIND[req.topic as keyof typeof OVERRIDE_KIND];
    if (admit && (!scan.pass_id || scan.outcome === 'ok')) throw notFound();
    if (admit && (await newerOwnScan(ctx.env.DB, actor, scan))) throw notFound();
    if (admit && !isOverridable(scan.reason as ScanReason | null))
      throw helpError('HELP_NOT_NEEDED', 'This scan cannot be overridden.');
    if (
      !wanted ||
      (wanted !== 'tag_confirm' && overridePolicyKind(scan.reason, scan.outcome) !== wanted)
    )
      throw notFound();
    kind = wanted;
    verdict = scanPolicy(policyActor(actor), { kind: wanted });
    if (admit && !verdict.allow && verdict.why === 'needs_approval' && scan.pass_id) {
      // The hash is the one the confirm's override act computes, so the grant spends on that act only.
      const requestHash = await requestHashOf(admitAct(scan.pass_id, scan.id));
      return { ...base, requestHash, needs: admitNeeds(kind, actor) };
    }
  }
  if (verdict.allow) throw helpError('HELP_NOT_NEEDED', 'This needs no approval.');
  if (verdict.why === 'forbidden')
    throw helpError('HELP_FORBIDDEN', 'Nobody can approve this here.');
  return {
    ...base,
    needs:
      req.topic === 'kiosk_admit'
        ? admitNeeds(kind, actor)
        : needsOf(kind, actor, { kind: 'check_in' }),
  };
}

/** Re-derive the facts of an approval from what the device names; a help request carries none. */
export async function deriveHelpFacts(
  ctx: ServiceContext,
  actor: ScanActor,
  req: ScanHelpRaise,
): Promise<HelpFacts> {
  // A kiosk asks only about its own held scan; an act or an undo in the body would name another guest's.
  if (isKioskRole(actor.scanner?.deviceRole) && (req.act || req.undo))
    throw helpError('HELP_FORBIDDEN', 'A kiosk cannot ask for that.');
  if (req.act) return actFacts(ctx, actor, req.act);
  const scanId = req.undo?.scanId ?? req.scanId;
  if (scanId) return scanFacts(ctx, actor, req, scanId);
  if (req.kind === 'help') return NONE;
  throw new ValidationError('An approval names the act, the undo or the scan.', []);
}
