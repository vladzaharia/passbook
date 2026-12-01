import type { z } from 'zod';
import type { ScanRole } from '@/shared/contracts/scan.ts';
import type {
  DeviceAlertsSchema,
  DeviceOwnershipSchema,
  ScanSurfaceChoice,
} from '@/shared/contracts/scan-device.ts';
import type {
  CreateScanningDeviceSchema,
  ScanInputPin,
} from '@/shared/contracts/scanning-sessions.ts';

export type DeviceKind = 'staff' | 'screen';
export type ScreenKind = 'customer' | 'monitor';

export interface AddDeviceDraft {
  kind: DeviceKind;
  name: string;
  layout: ScanSurfaceChoice;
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
  layout: 'auto',
  input: 'auto',
  screen: 'customer',
  ownership: 'shared',
  personalStaffId: '',
  ceiling: 'manager',
  alerts: 'default',
  coverage: null,
});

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
    ...(d.ownership === 'personal'
      ? { ownership: 'personal' as const, personalStaffId: d.personalStaffId }
      : {}),
    ...(d.ceiling === 'manager' ? {} : { signInCeiling: d.ceiling }),
    ...(d.alerts === 'default' ? {} : { alerts: d.alerts }),
    ...(d.coverage ? { coverage: d.coverage } : {}),
  };
}

export const ADD_STEPS = [
  { id: 'kind', title: 'Kind', heading: 'Choose a kind' },
  { id: 'device', title: 'Device', heading: 'Name the device' },
  { id: 'signin', title: 'Sign-in', heading: 'Who can sign in' },
  { id: 'alerts', title: 'Alerts', heading: 'Alerts and coverage' },
  { id: 'review', title: 'Review', heading: 'Check and create' },
] as const;
export type AddStepId = (typeof ADD_STEPS)[number]['id'];

export function addErrors(d: AddDeviceDraft) {
  return {
    device: d.name.trim() ? undefined : { name: 'Name the device.' },
    signin:
      d.kind === 'staff' && d.ownership === 'personal' && !d.personalStaffId
        ? { personalStaffId: 'Choose a person.' }
        : undefined,
  };
}
