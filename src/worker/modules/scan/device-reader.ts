import {
  defaultNfcReaderSettings,
  type NfcReaderSettings,
  NfcReaderSettingsSchema,
  type NfcReaderStatus,
  NfcReaderStatusSchema,
} from '../../../shared/contracts/nfc-reader.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import type { ScanningDeviceRow } from './repo-scanning-devices.ts';
import { kioskOf } from './scanning-device-revision.ts';

const parsed = <T>(
  schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  raw: unknown,
): T | null => {
  const r = schema.safeParse(raw);
  return r.success ? (r.data as T) : null;
};

const json = (raw: string | null): unknown => {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

/** What an admin chose: a Staff device's own column, a kiosk's `settings.kiosk`; the role default when unset or unreadable. */
export function nfcReaderSettingsOf(row: ScanningDeviceRow): NfcReaderSettings | undefined {
  if (isStaffDeviceRole(row.device_role))
    return (
      parsed(NfcReaderSettingsSchema, json(row.nfc_reader)) ?? defaultNfcReaderSettings('scan')
    );
  if (row.device_role === 'kiosk')
    return (
      parsed(NfcReaderSettingsSchema, kioskOf(row)?.nfcReader) ?? defaultNfcReaderSettings('kiosk')
    );
  return undefined;
}

/** What the device last reported: a Staff device in its `capabilities`, a kiosk in its status row. */
export function nfcReaderStatusOf(row: ScanningDeviceRow): NfcReaderStatus | null {
  if (row.device_role === 'kiosk') return parsed(NfcReaderStatusSchema, json(row.kiosk_reader));
  if (!isStaffDeviceRole(row.device_role) || row.reported_at === null) return null;
  const reader = readStoredCapabilities(row.capabilities)?.nfcReader;
  return reader ? { ...reader, reportedAt: row.reported_at } : null;
}

/** The reader fields of `ScanningDeviceSchema`: Staff devices and kiosks only. */
export function readerFieldsOf(row: ScanningDeviceRow) {
  const nfcReader = nfcReaderSettingsOf(row);
  return nfcReader
    ? { nfcReader, nfcReaderStatus: nfcReaderStatusOf(row), readerEpoch: row.reader_epoch }
    : {};
}
