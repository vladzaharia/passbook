import type { z } from 'zod';
import type {
  DeviceTypeRefusalSchema,
  DeviceTypeWarningCodeSchema,
} from '@/shared/contracts/scan-device-type-switch.ts';

export const TYPE_WARNING: Record<z.infer<typeof DeviceTypeWarningCodeSchema>, string> = {
  'kiosk-settings-required': 'Needs kiosk settings.',
  'kiosk-reference-missing': 'A saved kiosk setting no longer exists.',
  'no-camera': 'No camera; uses its reader.',
  'network-outside': 'Last seen outside the kiosk network.',
  'operator-too-small': 'Screen too small; shows Scanner.',
  'lock-unavailable': 'App cannot lock to the Kiosk.',
  'capability-unknown': 'Screen and input not reported yet.',
  'anyone-can-scan': 'Anyone at the device can scan.',
};

export const TYPE_REFUSAL: Record<z.infer<typeof DeviceTypeRefusalSchema>['code'], string> = {
  DEVICE_TYPE_UNSUPPORTED: 'Cannot take this type.',
  KIOSK_SETTINGS_REQUIRED: 'Needs kiosk settings first.',
  KIOSK_SETTINGS_INVALID: 'Kiosk settings are invalid.',
  SCREEN_SETTINGS_INVALID: 'Network list unreadable. Save one first.',
  FEATURE_NOT_INCLUDED: 'Not in your plan.',
  SCANNING_DEVICE_CHANGED: 'Changed meanwhile. Reopen.',
};

/** Pending, applied and failed read the same on a card and in the review. */
export const TYPE_FAILURE: Record<'unknown-type' | 'unsupported' | 'error', string> = {
  'unknown-type': 'Device does not know this type',
  unsupported: 'Device cannot show this type',
  error: 'Device reported an error',
};
