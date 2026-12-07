import { setLimit } from '../../../../test/helpers/index.ts';
import type { KioskDeviceSettings } from '../../../shared/contracts/scan-kiosk.ts';
import type { ScanKit } from '../scan/test-kit.ts';

/** A kiosk's `settings.kiosk` with Find me and Leaving on; override per test. */
export function kioskSettings(over: Partial<KioskDeviceSettings> = {}): KioskDeviceSettings {
  return {
    entries: { pass: true, findMe: true, code: false, walkIn: false, leaving: true },
    findMeKinds: ['name_phone', 'email', 'member'],
    direction: 'both',
    hours: null,
    staffedHours: null,
    idle: { warnS: 20, resetS: 60 },
    help: { unstaffedText: 'Please see the desk.' },
    walkIn: null,
    kioskExitRole: 'desk',
    kioskOverrideRole: 'door',
    network: { cidrs: [] },
    signatureRetentionDays: null,
    presetId: null,
    nfcReader: { use: false, model: 'any', connection: 'auto' },
    sound: false,
    ...over,
  } as KioskDeviceSettings;
}

/** A kiosk paired in the kit with its settings, on a plan that has self check-in. */
export async function pairKiosk(
  kit: ScanKit,
  templateId: string,
  kiosk: Partial<KioskDeviceSettings> = {},
  options: Parameters<ScanKit['scanner']>[0] = {},
) {
  await setLimit(kit.env.DB, kit.org.id, 'scanning.selfCheckIn', 1);
  return kit.scanner({
    deviceRole: 'kiosk',
    templateIds: [templateId],
    ...options,
    settings: { kiosk: kioskSettings(kiosk), ...(options.settings ?? {}) },
  });
}
