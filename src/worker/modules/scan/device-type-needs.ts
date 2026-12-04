import type { EntitlementKey } from '../../../shared/contracts/entitlements.ts';
import { PRESETS, ROLES } from '../../../shared/scan-arrangements.ts';
import { columnsOf, type DeviceType } from '../../../shared/scan-roles.ts';
import { liveNeeds } from './live-features.ts';

const TYPE_KEYS: readonly string[] = [
  'scanning.desk',
  'scanning.display',
  'scanning.selfCheckIn',
  'scanning.kioskWalkIn',
];
const GRANT_KEY = { operator: 'scanning.desk', display: 'scanning.display' } as const;

/**
 * The plan keys a layout's regions need: Operator regions the desk, Customer regions the display. The
 * resolver falls back at run time; the switch refuses up front so a plan never stores a layout it cannot show.
 */
export function arrangementNeeds(key: string | undefined): EntitlementKey[] {
  const preset = PRESETS.find((p) => p.key === key);
  if (!preset) return [];
  const roles = [
    ...('role' in preset.main ? [preset.main.role] : preset.main.panes),
    preset.outer.role,
    preset.external.role,
  ];
  const needs = roles.flatMap((r) => {
    const need = (ROLES[r] as { needs?: keyof typeof GRANT_KEY }).needs;
    return need ? [GRANT_KEY[need]] : [];
  });
  return [...new Set(needs)];
}

/**
 * Every plan key the target type, its kiosk settings and its layout use, through the live-plan rules
 * (`liveNeeds`): the type's own key only when the type changes, the walk-in keys whenever settings carry them.
 */
export function switchNeeds(
  from: DeviceType,
  to: DeviceType,
  kiosk: unknown,
  arrangement: string | undefined,
): EntitlementKey[] {
  const cols = columnsOf(to);
  const keys = liveNeeds(cols.deviceRole, to === 'kiosk' ? kiosk : {}, cols.surface)
    .map((n) => n.key)
    .filter((k) => TYPE_KEYS.includes(k))
    .filter((k) => from !== to || k === 'scanning.kioskWalkIn');
  return [...new Set([...keys, ...arrangementNeeds(arrangement)])] as EntitlementKey[];
}
