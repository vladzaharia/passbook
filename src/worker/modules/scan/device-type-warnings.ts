import type { z } from 'zod';
import type { DeviceTypeWarningSchema } from '../../../shared/contracts/scan-device-type-switch.ts';
import { ScreenNetworkSchema } from '../../../shared/contracts/scan-screen-network.ts';
import { ipAllowed } from '../../platform/ip-allow.ts';
import type { Prepared } from './device-type-prepare.ts';

type Warning = z.infer<typeof DeviceTypeWarningSchema>;

/**
 * The soft findings of a switch, for the dry run and the result. None blocks: a refusal carries its own
 * code. The device's last network is the /24 it last called from, so a /32 entry reads as outside.
 */
export function switchWarnings(p: Prepared, lastIpPrefix: string | null): Warning[] {
  const out: Warning[] = [];
  const reason = p.option?.reason;
  const { caps, to } = p;
  if (to === 'kiosk' && p.refusal?.code === 'KIOSK_SETTINGS_REQUIRED')
    out.push({ code: 'kiosk-settings-required' });
  if (p.referenceMissing) out.push({ code: 'kiosk-reference-missing' });
  if (
    (to === 'scanner' || to === 'kiosk') &&
    caps?.camera === 'unavailable' &&
    caps.native?.camera.available !== true &&
    reason !== 'no-input'
  )
    out.push({ code: 'no-camera', detail: 'Scans through the reader only.' });
  // A lock carried from a screen lives in the settings to store, not in the kiosk settings read.
  const carried =
    p.settingsOut === undefined
      ? undefined
      : ScreenNetworkSchema.safeParse(
          (JSON.parse(p.settingsOut) as { kiosk?: { network?: unknown } }).kiosk?.network,
        ).data?.cidrs;
  const cidrs = carried ?? p.kioskNext?.network.cidrs ?? [];
  if (
    to === 'kiosk' &&
    cidrs.length > 0 &&
    lastIpPrefix !== null &&
    /^\d+\.\d+\.\d+$/.test(lastIpPrefix) &&
    !ipAllowed(`${lastIpPrefix}.1`, cidrs) &&
    !ipAllowed(`${lastIpPrefix}.254`, cidrs)
  )
    out.push({ code: 'network-outside', detail: 'The device last called from another network.' });
  if (reason === 'operator-too-small') out.push({ code: reason });
  if (to === 'kiosk' && caps && (caps.native ? (caps.native.lock ?? 'none') === 'none' : true))
    out.push({ code: 'lock-unavailable' });
  if (reason === 'capability-unknown') out.push({ code: reason });
  if (
    p.from === 'kiosk' &&
    (to === 'scanner' || to === 'operator') &&
    p.storedSettings.staffSignIn !== true
  )
    out.push({ code: 'anyone-can-scan', detail: 'Staff sign-in is off.' });
  return out;
}
