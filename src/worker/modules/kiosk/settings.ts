import type { Mode } from '../../../shared/contracts/common.ts';
import type { KioskDeviceSettings } from '../../../shared/contracts/scan-kiosk.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { FeatureNotIncludedError, ValidationError } from '../../platform/errors.ts';
import { entitledIn } from '../../platform/feature-guard.ts';
import { ipListTooBroad, parseCidr } from '../../platform/ip-allow.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ResolvedSessionScope } from '../scan/scanning-session-dto.ts';

const refuse = (message: string, path: string, code: string) =>
  new ValidationError(message, [{ path, message }], code);

/**
 * The rules a stored kiosk setting must meet beyond its shape: the network list is one the guard can
 * enforce (the lock itself is checked per request, not here) and the walk-in template is one the
 * session accepts (K-D17).
 */
export function validateKioskSettings(
  settings: KioskDeviceSettings,
  scope: ResolvedSessionScope,
): void {
  const { cidrs } = settings.network;
  if (cidrs.some((entry) => parseCidr(entry) === null))
    throw refuse(
      'Use ranges like 203.0.113.0/24 with no host bits.',
      'network.cidrs',
      'KIOSK_CIDR_INVALID',
    );
  if (ipListTooBroad(cidrs))
    throw refuse(
      'That list is too broad to restrict the kiosk. Use narrower ranges.',
      'network.cidrs',
      'KIOSK_CIDR_TOO_BROAD',
    );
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
