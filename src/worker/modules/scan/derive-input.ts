import type { Mode } from '../../../shared/contracts/common.ts';
import type { ScreenKind } from '../../../shared/contracts/scan-settings-base.ts';
import { BASELINE_INPUT, deriveAll } from '../../../shared/scan-derive.ts';
import type { DeriveInput } from '../../../shared/scan-derive-types.ts';
import type { DerivedSettings } from '../../../shared/scan-resolve.ts';
import { isEntitled } from '../../platform/entitlements.ts';
import { entitlementsIn } from '../../platform/feature-guard.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readDeriveFacts } from './repo-derive-facts.ts';
import type { ScanningDeviceRow } from './repo-scanning-devices.ts';

/** What the resolver needs besides the stored levels: the derive table's values and the device facts. */
export interface DeriveContext {
  derived: DerivedSettings;
  facts: { boundManager: boolean };
}

const SCREEN_OF: Partial<Record<string, ScreenKind>> = { scan: 'scanner', kiosk: 'kiosk' };

/**
 * The derived defaults for one door (and device) from the plan and the door's staff. The device's own
 * hardware report is not read here yet: it counts as "has not reported", so reader, NFC and camera keep
 * their baseline. Required by every resolve, so a caller that forgets it cannot lower security.
 */
export async function deriveContextFor(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  device?: Pick<ScanningDeviceRow, 'device_role' | 'ownership' | 'personal_staff_id'> | null,
): Promise<DeriveContext> {
  const [entitlements, staff] = await Promise.all([
    entitlementsIn(ctx, orgId, mode),
    readDeriveFacts(
      ctx.env.DB,
      orgId,
      device?.ownership === 'personal' ? (device.personal_staff_id ?? null) : null,
    ),
  ]);
  const boundManager = staff.bound_manager > 0;
  const input: DeriveInput = {
    ...BASELINE_INPUT,
    plan: {
      desk: isEntitled(entitlements, 'scanning.desk'),
      approvals: isEntitled(entitlements, 'scanning.approvals'),
      staff: isEntitled(entitlements, 'scanning.staff'),
      nfcTags: isEntitled(entitlements, 'nfc.tags'),
    },
    device: { ...BASELINE_INPUT.device, kind: (device && SCREEN_OF[device.device_role]) || null },
    door: {
      ...BASELINE_INPUT.door,
      staffWithPins: staff.staff,
      managers: staff.managers,
      boundManager,
    },
  };
  return { derived: deriveAll(input), facts: { boundManager } };
}
