import type { Mode } from '../../../shared/contracts/common.ts';
import type { KioskDeviceSettings } from '../../../shared/contracts/scan-kiosk.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { FeatureNotIncludedError, ValidationError } from '../../platform/errors.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import { ipListTooBroad, parseCidr } from '../../platform/ip-allow.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgRetention } from '../retention/plan.ts';
import type { ResolvedSessionScope } from '../scan/scanning-session-dto.ts';
import { orgAgreementIds, orgTemplateIds } from './repo-refs.ts';

const refuse = (message: string, path: string, code: string) =>
  new ValidationError(message, [{ path, message }], code);

/** A network list the guard can enforce: valid ranges, none so broad that the lock means nothing. */
export function validateNetworkList(cidrs: readonly string[], subject: 'kiosk' | 'screen'): void {
  if (cidrs.some((entry) => parseCidr(entry) === null))
    throw refuse(
      'Use ranges like 203.0.113.0/24 with no host bits.',
      'network.cidrs',
      'KIOSK_CIDR_INVALID',
    );
  if (ipListTooBroad(cidrs))
    throw refuse(
      `That list is too broad to restrict the ${subject === 'kiosk' ? 'Lobby' : subject}. Use narrower ranges.`,
      'network.cidrs',
      'KIOSK_CIDR_TOO_BROAD',
    );
}

/**
 * The rules a stored kiosk setting must meet beyond its shape: the network list is one the guard can
 * enforce (the lock itself is checked per request, not here) and the walk-in template is one the
 * session accepts (K-D17).
 */
export function validateKioskSettings(
  settings: KioskDeviceSettings,
  scope: ResolvedSessionScope,
): void {
  validateNetworkList(settings.network.cidrs, 'kiosk');
  const walkIn = settings.walkIn;
  if (walkIn && !settings.entries.walkIn)
    throw refuse('Turn walk-in on or clear its settings.', 'walkIn', 'KIOSK_WALK_IN_OFF');
  if (settings.entries.walkIn && !walkIn)
    throw refuse('Choose the walk-in pass and its fields.', 'walkIn', 'KIOSK_WALK_IN_MISSING');
  if (
    walkIn &&
    scope.restricted &&
    ![...scope.templateIds, ...(scope.entryTemplateIds ?? [])].includes(walkIn.templateId)
  )
    throw refuse(
      'Choose a pass the session accepts.',
      'walkIn.templateId',
      'KIOSK_WALK_IN_TEMPLATE',
    );
}

/** The walk-in pass and agreements are this org's own (agreements also this mode's). */
export async function checkKioskReferences(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  settings: KioskDeviceSettings,
  /** The walk-in template already stored: an unchanged one is not re-checked, so archiving it does not block other edits. */
  storedTemplateId?: string,
  /** Agreements already on the kiosk: only newly added ones are checked, so archiving one does not block other edits. */
  storedAgreementIds: readonly string[] = [],
): Promise<void> {
  const kept = settings.signatureRetentionDays;
  if (kept !== null) {
    // Walk-ins are guest passes: a signature never outlives the org's `visitors` retention (K-D10).
    // `true` resolves the days a legal hold is suspending: a hold must not lift the cap.
    const pass = (await orgRetention(ctx, orgId, true)).visitors;
    if (pass.kind === 'run' && kept > pass.days)
      throw refuse(
        `Keep signatures no longer than passes: ${pass.days} days.`,
        'signatureRetentionDays',
        'KIOSK_SIGNATURE_RETENTION',
      );
  }
  const walkIn = settings.walkIn;
  if (!walkIn) return;
  if (
    walkIn.templateId !== storedTemplateId &&
    !(await orgTemplateIds(ctx.env.DB, orgId, [walkIn.templateId])).has(walkIn.templateId)
  )
    throw refuse(
      'Choose one of this organization’s passes.',
      'walkIn.templateId',
      'KIOSK_WALK_IN_TEMPLATE',
    );
  const added = walkIn.agreementIds.filter((id) => !storedAgreementIds.includes(id));
  if (added.length === 0) return;
  const found = await orgAgreementIds(ctx.env.DB, orgId, mode, added);
  const at = walkIn.agreementIds.findIndex((id) => added.includes(id) && !found.has(id));
  if (at >= 0)
    throw refuse(
      'Choose a published agreement from this organization.',
      `walkIn.agreementIds.${at}`,
      'KIOSK_AGREEMENT_MISSING',
    );
}

/** Self check-in for every kiosk, plus walk-ins and agreements when it takes them. Waived in Test. */
export async function requireKioskGates(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  settings: Pick<KioskDeviceSettings, 'entries'> | null,
): Promise<void> {
  if (!(await entitledIn(ctx, orgId, 'scanning.selfCheckIn', mode)))
    throw new FeatureNotIncludedError(
      'scanning.selfCheckIn',
      featureNotIncluded('scanning.selfCheckIn'),
    );
  if (settings?.entries.walkIn && !(await entitledIn(ctx, orgId, 'scanning.kioskWalkIn', mode)))
    throw new FeatureNotIncludedError(
      'scanning.kioskWalkIn',
      featureNotIncluded('scanning.kioskWalkIn'),
    );
}
