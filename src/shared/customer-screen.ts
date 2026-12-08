import { PRESETS } from './scan-arrangements.ts';
import { isCustomerRole } from './scan-roles.ts';

/** A device is a customer screen by its role, or by an arrangement it was set to that has a customer region. */
export function isCustomerScreenOf(deviceRole: string, arrangement: string | undefined): boolean {
  if (isCustomerRole(deviceRole)) return true;
  const preset = arrangement === undefined ? undefined : PRESETS.find((p) => p.key === arrangement);
  if (!preset) return false;
  const regions = [
    ...('role' in preset.main ? [preset.main.role] : preset.main.panes),
    preset.outer.role,
    preset.external.role,
  ];
  return regions.includes('customer');
}
