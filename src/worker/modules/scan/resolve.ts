import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import { HIDDEN_STOP_LABEL } from '../../../passkit/template/scan-display/privacy.ts';
import type { PassJson, PassStyle } from '../../../passkit/types.ts';
import { PASS_STYLES } from '../../../passkit/types.ts';
import type { Channel } from '../../../shared/contracts/channels.ts';
import type { CheckInPolicy } from '../../../shared/contracts/check-in.ts';
import type { ScanAccess, ScanOccupancy, ScanReason } from '../../../shared/contracts/scan.ts';
import {
  type ResolvedScanAction,
  type ResolvedScanManifest,
  scanOf,
} from '../../../shared/scan-defaults.ts';
import { isCustomerRole, isMonitorRole, isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { type Entitlements, entitlementsOf, isEntitled } from '../../platform/entitlements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { isNotFound } from '../passes/builder.ts';
import type { Pass } from '../passes/repo-map.ts';
import type { FoundAccess } from './access-types.ts';
import { policyAction } from './admission.ts';
import type { AdmissionPlan } from './admission-types.ts';
import { visibleIdentity, visibleSource } from './card-semantics.ts';
import type { CredentialTombstoneSnapshot } from './credential-input.ts';
import { cardPrivacy } from './dto-projection.ts';
import type { ScanActor } from './guard.ts';
import { scannerPassState } from './member-photo.ts';
import type { FoundOccupancy } from './occupancy/admission.ts';
import {
  type Candidate,
  hasScanPolicy,
  type ReleaseSnapshot,
  type WalletSnapshot,
} from './repo-lookup.ts';
import { candidateWallet, matchesEvent, type TemplateRef } from './resolve-candidates.ts';
import { currentActions } from './resolve-policy.ts';
import { resolveCandidateReadTemplates } from './template-read-snapshot.ts';

export interface Found extends ReleaseSnapshot, WalletSnapshot, CredentialTombstoneSnapshot {
  pass: Pass;
  /** Exact organization and template policy revisions observed with the pass. */
  orgRevision: number | null;
  templateRevision: number | null;
  /** Original candidate for internal live-display authorization, never projected. */
  liveCandidate?: Candidate;
  passJson: PassJson;
  connectionGeneration: number | null;
  template: ResolvedTemplate;
  /** Current approved revision, or the pinned revision for an eligible pre-release pass. */
  activeVersion: string;
  /** Compatible display version observed with the original candidate. */
  displayTemplateVersion: string | null;
  /** The current source/role policy, even when its display cannot be used for this pass. */
  activePolicy: ResolvedTemplate;
  /** Effective display policy: active only when the build keys match. */
  activeTemplate: ResolvedTemplate;
  scan: ResolvedScanManifest;
  ref: TemplateRef;
  checkInRules?: CheckInPolicy;
  admission?: AdmissionPlan;
  /** Internal event admission captured with action reads when no public check-in policy is set. */
  eventAdmission?: AdmissionPlan;
  eventAdmissionReason?: ScanReason | null;
  /** An Access card at a door: the verdict and the gate's rules (AX 3.4). Never on an event scanner. */
  access?: FoundAccess;
  /** An Access card at a door with a tracked zone: where the scan counts and which way (SA §20.3). */
  occupancy?: FoundOccupancy;
  /**
   * Set only when `foundOf` was asked for a possible exit and the pass is voided or past its end.
   * Such a Found may only commit a tap-out (OC4); evaluation refuses every other action on it.
   */
  inactive?: 'voided' | 'expired';
  /** The scan code the request carried, when the read came by code: scrubbed like the pass's own code. */
  presentedCode?: string;
  /** An Access card on hold that is tapping out (OC4): recorded on the scan, never a refusal. */
  suspended?: boolean;
}

/** Everything a stop step knows: the pass and template only when a step got far enough to find them. */
export interface Stop
  extends Partial<ReleaseSnapshot>,
    Partial<WalletSnapshot>,
    Partial<CredentialTombstoneSnapshot> {
  stop: true;
  kind: 'refused' | 'heads_up';
  reason: ScanReason;
  pass: Pass | null;
  ref: TemplateRef | null;
  /** The time the copy names: when it opens, ended, was removed or voided. */
  at: number | null;
  /** An Access card's verdict, for the outcome and the scan row. */
  access?: ScanAccess;
  /** A held re-entry: how long until the next. */
  cooldownRemainingMs?: number;
  /** A held Auto flip: the place as read and the direction offered. */
  occupancy?: ScanOccupancy;
  flags: string[];
  /** The channel a `channel_off` refusal names. */
  channel?: Channel;
  /** A refused inactive pass that is inside on a scanner that can tap out: the check-out is offered (OC4). */
  exitAllowed?: boolean;
  found: Found | null;
  /** Internal ledger linkage for an inactive pass; never an output identity. */
  auditPassId?: string;
  /** Original inactive candidate for internal atomic output authorization only. */
  auditCandidate?: Candidate;
  auditPassSnapshot?: Pick<
    Pass,
    | 'orgId'
    | 'mode'
    | 'identityId'
    | 'serial'
    | 'templateId'
    | 'templateVersion'
    | 'releaseId'
    | 'version'
    | 'revision'
    | 'linkGeneration'
    | 'credentialGeneration'
    | 'lifecycleGeneration'
    | 'imageGeneration'
    | 'status'
    | 'removedAt'
    | 'deletedAt'
    | 'testDataQuarantined'
    | 'connectionId'
  > &
    ReleaseSnapshot &
    WalletSnapshot &
    CredentialTombstoneSnapshot & {
      connectionGeneration: number | null;
      activeTemplateVersion: string | null;
      orgRevision: number | null;
      templateRevision: number | null;
    };
  connectionGeneration?: number | null;
  activeTemplateVersion?: string | null;
  orgRevision?: number | null;
  templateRevision?: number | null;
  /** Internal only: no commit without a current release and compatible pass build. */
  stale?: true;
  hard?: boolean;
}
export type Evaluated = { stop: false; found: Found } | Stop;

export const styleOf = (passJson: PassJson): string =>
  PASS_STYLES.find((s: PassStyle) => s in passJson) ?? 'generic';

/** Scope of a candidate for scanner assets and live recipients; database authority is rechecked separately. */
export function candidateInScope(actor: ScanActor, candidate: Candidate): boolean {
  const scanner = actor.scanner;
  if (
    actor.invalidScannerScope ||
    (actor.scanningSession && actor.scanningSession.status !== 'active') ||
    (actor.principal === 'scanner' && !scanner) ||
    (actor.scanningSession && !scanner) ||
    isCustomerRole(scanner?.deviceRole) ||
    (actor.role === null && !isMonitorRole(scanner?.deviceRole)) ||
    (scanner &&
      (scanner.orgId !== actor.orgId ||
        scanner.mode !== actor.mode ||
        scanner.revokedAt !== null)) ||
    candidate.pass.orgId !== actor.orgId ||
    candidate.pass.mode !== actor.mode ||
    candidate.pass.testDataQuarantined ||
    (scanner?.eventId && !actor.scanningSession && actor.event?.id !== scanner.eventId) ||
    (actor.event && actor.templateIds.length === 0)
  )
    return false;
  if (actor.templateIds.length > 0 && !actor.templateIds.includes(candidate.pass.templateId))
    return false;
  if (actor.templateIds.length === 0 && actor.scanningSession && isMonitorRole(scanner?.deviceRole))
    return false;
  if (
    actor.templateIds.length === 0 &&
    isStaffDeviceRole(scanner?.deviceRole) &&
    !actor.settings.acceptAllTemplates
  )
    return false;
  return matchesEvent(actor, candidate.pass);
}

/** An event checks an Access card in once, like any ticket (AX 5): the card's own `always` does not apply. */
const eventOnce = (action: ResolvedScanAction, access: boolean): ResolvedScanAction =>
  access && action.kind === 'check_in' ? { ...action, repeat: 'once' } : action;

const customScreens = async (
  ctx: ServiceContext,
  orgId: string,
  read?: Entitlements,
): Promise<boolean> =>
  isEntitled(read ?? (await entitlementsOf(ctx, orgId)), 'scanning.displayCustom');

export async function foundOf(
  ctx: ServiceContext,
  c: Candidate,
  actor?: ScanActor,
  options?: {
    /** Only templates verified against the original candidate's live snapshot. */
    verifiedTemplates?: { pinned: ResolvedTemplate; active: ResolvedTemplate };
    /** The scan may be a tap-out: a voided or ended pass comes back as `inactive` instead of null (OC4). */
    exit?: boolean;
    /** The org's entitlements, when the caller read them in its own batch. */
    entitlements?: Entitlements;
  },
): Promise<Found | null> {
  if (c.pass.connectionId !== null && c.connectionGeneration === null) return null;
  if (c.orgRevision == null || c.templateRevision == null) return null;
  if (!hasScanPolicy(c) || !c.activeTemplateVersion) return null;
  const passJson = candidateWallet(c);
  if (!passJson) return null;
  if (actor && (actor.role === null || !candidateInScope(actor, c))) return null;
  const verified = options?.verifiedTemplates ?? resolveCandidateReadTemplates(c);
  if (
    !verified ||
    verified.pinned.id !== c.pass.templateId ||
    verified.pinned.version !== c.pass.templateVersion ||
    verified.active.id !== c.pass.templateId ||
    verified.active.version !== c.activeTemplateVersion ||
    (verified.pinned.orgId !== null && verified.pinned.orgId !== c.pass.orgId) ||
    (verified.active.orgId !== null && verified.active.orgId !== c.pass.orgId)
  )
    return null;
  try {
    const template = verified.pinned;
    const activePolicy = verified.active;
    const activeTemplate =
      c.displayTemplateVersion === c.activeTemplateVersion ? activePolicy : template;
    const state = scannerPassState(c, passJson, ctx.clock.now());
    if (state === null || (state !== 'active' && !options?.exit)) return null;
    const rules = c.checkInRules ?? {};
    const scan = scanOf(template.manifest);
    // A custom scan screen rides the plan in Live (Test is waived): without it the default screen shows.
    const configured = scanOf(activeTemplate.manifest).display;
    const display =
      configured &&
      c.pass.mode === 'live' &&
      !(await customScreens(ctx, c.pass.orgId, options?.entitlements))
        ? undefined
        : configured;
    const found: Found = {
      pass: c.pass,
      orgRevision: c.orgRevision,
      templateRevision: c.templateRevision,
      activeReleaseId: c.activeReleaseId,
      activeReleaseGeneration: c.activeReleaseGeneration,
      activeReleaseVersion: c.activeReleaseVersion,
      activeReleaseCandidateHash: c.activeReleaseCandidateHash,
      liveCandidate: c,
      connectionGeneration: c.connectionGeneration,
      passJson,
      passPersonalizationSnapshot: c.passPersonalizationSnapshot,
      fieldSourcesSnapshot: c.fieldSourcesSnapshot,
      assetPhoto: c.assetPhoto,
      passJsonSnapshot: c.passJsonSnapshot,
      walletVersion: c.walletVersion,
      walletTemplateVersion: c.walletTemplateVersion,
      versionPersonalization: c.versionPersonalization,
      identityPassTypeIdentifier: c.identityPassTypeIdentifier,
      identityTeamIdentifier: c.identityTeamIdentifier,
      identityRevision: c.identityRevision,
      transferPending: c.transferPending,
      credentialKeysetCommitment: c.credentialKeysetCommitment,
      credentialTombstoneRefs: c.credentialTombstoneRefs,
      otherModeCredentialTombstoneRefs: c.otherModeCredentialTombstoneRefs,
      template,
      activeVersion: c.activeTemplateVersion,
      displayTemplateVersion: c.displayTemplateVersion,
      activePolicy,
      activeTemplate,
      scan: {
        ...scan,
        display,
        actions: currentActions(scan.actions, scanOf(activePolicy.manifest).actions).map((action) =>
          eventOnce(
            policyAction(action, {
              ...rules,
              mode: rules.mode ?? actor?.settings.checkIn?.mode,
            }),
            scan.access !== undefined && !!actor?.event,
          ),
        ),
      },
      checkInRules: rules,
      ref: { name: template.manifest.name, style: styleOf(passJson) },
      ...(state === 'active' ? {} : { inactive: state }),
    };
    // F8: an inactive pass discloses no identity, even to the tap-out that OC4 allows.
    if (found.inactive) found.pass = { ...found.pass, displayTitle: null, displaySubtitle: null };
    else if (actor) {
      const identity = visibleIdentity(found, actor);
      found.pass = {
        ...found.pass,
        displayTitle: identity.title,
        displaySubtitle: identity.subtitle,
      };
    }
    return found;
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

/**
 * The flags that are on for this pass (SA 4.1); a stop flag holds the check-in until confirmed.
 * For a scanner, a flag whose source or label it may not read is left out, except a stop flag:
 * it still holds the door, so it shows as a generic one rather than as no reason at all.
 */
export function activeFlags(found: Found, actor?: ScanActor): { label: string; stop: boolean }[] {
  if (found.inactive) return [];
  const privacy = actor ? cardPrivacy(found, actor) : null;
  const flags: { label: string; stop: boolean }[] = [];
  for (const f of found.scan.flags ?? []) {
    const value = found.pass.personalization[f.input];
    const on = f.equals
      ? f.equals.includes(String(value))
      : value !== undefined && value !== null && value !== '' && value !== false && value !== 0;
    if (!on) continue;
    const hidden =
      actor &&
      privacy &&
      (!visibleSource(found, actor, f.input, privacy) || !privacy.safe(f.label));
    const label = hidden ? HIDDEN_STOP_LABEL : f.label;
    if (hidden && f.stop !== true) continue;
    if (!flags.some((flag) => flag.label === label && flag.stop === (f.stop === true)))
      flags.push({ label, stop: f.stop === true });
  }
  return flags;
}
