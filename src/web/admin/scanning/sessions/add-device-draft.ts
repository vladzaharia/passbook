import type { z } from 'zod';
import type { ScanRole } from '@/shared/contracts/scan.ts';
import type {
  DeviceAlertsSchema,
  DeviceOwnershipSchema,
  ScanSurface,
} from '@/shared/contracts/scan-device.ts';
import type {
  CreateScanningDeviceSchema,
  ScanInputPin,
  UpdateScanningDeviceSchema,
} from '@/shared/contracts/scanning-sessions.ts';
import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { SCAN_SURFACE_LABELS } from '@/shared/scan-surfaces.ts';

export type DeviceKind = 'staff' | 'screen';
export type ScreenKind = 'customer' | 'monitor';

export interface AddDeviceDraft {
  kind: DeviceKind;
  name: string;
  layout: ScanSurface;
  input: ScanInputPin;
  screen: ScreenKind;
  ownership: z.infer<typeof DeviceOwnershipSchema>;
  personalStaffId: string;
  ceiling: ScanRole;
  /** `default` leaves the layout's own alerts. */
  alerts: 'default' | z.infer<typeof DeviceAlertsSchema>;
  /** Zone ids; absent: every zone in the session. */
  coverage: string[] | null;
}

export const emptyAddDraft = (name = ''): AddDeviceDraft => ({
  kind: 'staff',
  name,
  layout: 'phone',
  input: 'auto',
  screen: 'customer',
  ownership: 'shared',
  personalStaffId: '',
  ceiling: 'manager',
  alerts: 'default',
  coverage: null,
});

/** What Add device takes: the server refuses owner, sign-in ceiling, alerts and coverage here. */
export function addDeviceBody(
  d: AddDeviceDraft,
  name: string,
): z.input<typeof CreateScanningDeviceSchema> {
  if (d.kind === 'screen') return { name, deviceRole: d.screen };
  return {
    name,
    deviceRole: 'scan',
    surface: d.layout,
    ...(d.input === 'auto' ? {} : { input: d.input }),
  };
}

/** The staff fields that differ from the defaults, saved by an edit once the device exists. */
export function staffFieldsBody(
  d: AddDeviceDraft,
): z.input<typeof UpdateScanningDeviceSchema> | null {
  if (d.kind !== 'staff') return null;
  const body: z.input<typeof UpdateScanningDeviceSchema> = {
    ...(d.ownership === 'personal'
      ? { ownership: 'personal' as const, personalStaffId: d.personalStaffId }
      : {}),
    ...(d.ceiling === 'manager' ? {} : { signInCeiling: d.ceiling }),
    ...(d.alerts === 'default' ? {} : { alerts: d.alerts }),
    ...(d.coverage ? { coverage: d.coverage } : {}),
  };
  return Object.keys(body).length ? body : null;
}

export const ADD_STEPS = [
  { id: 'kind', title: 'Kind', heading: 'Choose a kind' },
  { id: 'device', title: 'Device', heading: 'Name the device' },
  { id: 'signin', title: 'Sign-in', heading: 'Who can sign in' },
  { id: 'alerts', title: 'Alerts', heading: 'Alerts and coverage' },
  { id: 'review', title: 'Review', heading: 'Check and pair' },
] as const;
export type AddStepId = (typeof ADD_STEPS)[number]['id'];

export const LIMIT_ERROR = 'Your plan has no more devices.';

/** `full`: the plan's device count is used up. */
export function addErrors(d: AddDeviceDraft, full = false) {
  return {
    kind: full ? { limit: LIMIT_ERROR } : undefined,
    device: d.name.trim() ? undefined : { name: 'Name the device.' },
    signin:
      d.kind === 'staff' && d.ownership === 'personal' && !d.personalStaffId
        ? { personalStaffId: 'Choose a person.' }
        : undefined,
  };
}

/** The four faces a pairing code can take: a staff layout or a screen. */
export type DeviceTile = 'phone' | 'operator' | 'customer' | 'monitor';

export const tileOf = (d: AddDeviceDraft): DeviceTile =>
  d.kind === 'screen' ? d.screen : d.layout === 'operator' ? 'operator' : 'phone';

export const TILE_LABEL: Record<DeviceTile, string> = {
  phone: SCAN_SURFACE_LABELS.phone,
  operator: SCAN_SURFACE_LABELS.operator,
  customer: SCAN_HELP_COPY.kind.customer,
  monitor: SCAN_HELP_COPY.kind.monitor,
};

export const withTile = (tile: DeviceTile): Partial<AddDeviceDraft> =>
  tile === 'customer' || tile === 'monitor'
    ? { kind: 'screen', screen: tile }
    : { kind: 'staff', layout: tile };

/** What each done step shows on the rail: the chosen value. */
export function addSummaries(d: AddDeviceDraft): Partial<Record<AddStepId, string>> {
  const staff = d.kind === 'staff';
  return {
    kind: TILE_LABEL[tileOf(d)],
    device: d.name.trim() || undefined,
    signin: staff ? SCAN_HELP_COPY.ownership[d.ownership] : undefined,
    alerts: staff ? (d.alerts === 'off' ? 'Off' : 'On') : undefined,
  };
}
