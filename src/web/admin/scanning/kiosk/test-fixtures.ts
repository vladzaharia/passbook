import { type KioskStatus, KioskStatusSchema } from '@/shared/contracts/scan-kiosk.ts';
import {
  type ScanningDevice,
  ScanningSessionDetailSchema,
} from '@/shared/contracts/scanning-sessions.ts';
import { managedSession } from '../sessions/test-fixtures.ts';

const base = managedSession.devices[0] as ScanningDevice;

export const kioskSettingsFixture = {
  entries: { pass: true, findMe: true, code: false, walkIn: false, leaving: true },
  findMeKinds: ['name_phone'],
  direction: 'both',
  hours: null,
  staffedHours: null,
  idle: { warnS: 30, resetS: 60 },
  help: { unstaffedText: 'Ask the desk when it is staffed.' },
  walkIn: null,
  kioskExitRole: 'desk',
  kioskOverrideRole: 'door',
  network: { cidrs: [] },
  signatureRetentionDays: null,
  presetId: null,
};

export const kioskDevice = (over: Partial<ScanningDevice> = {}): ScanningDevice => ({
  ...base,
  id: 'kiosk-1',
  name: 'Front kiosk',
  deviceRole: 'kiosk',
  surface: 'phone',
  effectiveSurface: null,
  kiosk: kioskSettingsFixture,
  ...over,
});

export const kioskSession = (device: ScanningDevice = kioskDevice()) =>
  ScanningSessionDetailSchema.parse({ ...managedSession, devices: [device] });

export const kioskStatus = (over: Partial<KioskStatus> = {}): KioskStatus =>
  KioskStatusSchema.parse({
    screen: 'home',
    at: Date.now(),
    battery: { pct: 72, charging: true },
    camera: 'available',
    nfcReader: null,
    today: { pass: 12, findMe: 5, code: 2, walkIn: 0, group: 1, leaving: 3 },
    help: { opened: 2, medianAnswerS: 40 },
    misses: { today: 1, locked: false },
    pinLocked: false,
    pinLockScope: null,
    ...over,
  });
