import type { DeviceTypeReason } from '../contracts/scan-device-type.ts';
import type { DeviceType } from '../scan-roles.ts';

/** Beside a screen's allowed-networks field when the stored list cannot be read. */
export const SCREEN_NETWORK_UNREADABLE =
  'This screen’s network list is unreadable. Save a list to fix it.';

/** Device type words for the console picker, the device list and the API docs. */
export const DEVICE_TYPE_COPY = {
  names: {
    scanner: 'Scanner',
    operator: 'Operator',
    customer: 'Customer screen',
    kiosk: 'Kiosk',
    monitor: 'Monitor',
  } satisfies Record<DeviceType, string>,
  /** Beside an option; `plan` opens the "Included from <plan>" page instead. */
  reasons: {
    plan: 'Not in your plan.',
    'operator-too-small': 'Screen cannot fit Operator; shows Scanner.',
    'no-input': 'No camera or reader.',
    'capability-unknown': 'Not reported yet.',
  } satisfies Record<DeviceTypeReason, string>,
  /** `{plan}` is the plan's name. */
  suspended: 'Suspended · Included from {plan}',
  status: { pending: 'Pending', applied: 'Applied', failed: 'Failed' },
} as const;
