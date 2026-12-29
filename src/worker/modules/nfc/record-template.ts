import { scanOf } from '../../../shared/scan-defaults.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { resolveTemplate } from '../passes/builder.ts';

export function plainRecordScan(scan: ReturnType<typeof scanOf>) {
  const [action] = scan.actions;
  return (
    !scan.access &&
    !scan.window &&
    !scan.flags?.some((flag) => flag.stop) &&
    !scan.profileChecks?.some((pin) => pin.required) &&
    (!scan.tags?.uses || scan.tags.uses.includes('member')) &&
    (!scan.checkIn?.mode || scan.checkIn.mode === 'daily') &&
    !scan.checkIn?.days &&
    !scan.checkIn?.durationMinutes &&
    scan.actions.length === 1 &&
    action?.kind === 'check_in' &&
    action.repeat === 'daily' &&
    !action.confirm &&
    action.minRole === 'door'
  );
}

// The ordinary offline list also accepts once-only tickets. Compact admission is daily only.
export async function requireRecordTemplate(
  ctx: ServiceContext,
  orgId: string,
  templateId: string,
  version: string,
  required = false,
) {
  const { manifest } = await resolveTemplate(ctx, orgId, templateId, version);
  const scan = scanOf(manifest);
  if (required || !plainRecordScan(scan)) {
    const message =
      'Choose a pass with one daily check-in and no required profile or access checks.';
    throw new ValidationError(message, [{ path: 'passId', message }]);
  }
}
