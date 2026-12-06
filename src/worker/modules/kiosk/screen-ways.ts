import { NfcReaderStatusSchema } from '../../../shared/contracts/nfc-reader.ts';
import type { KioskScreenInfo } from '../../../shared/contracts/scan-kiosk-screen.ts';

type Way = KioskScreenInfo['ways'][number];
type Media = KioskScreenInfo['media'][number];

/** What a heartbeat reports of the device's inputs. */
export interface KioskReport {
  camera: string;
  nfcReader: { state: string; transport: string | null } | null;
}

const RANK: readonly Way[] = ['reader', 'nfc', 'camera', 'typed'];

/** The stored `scan_kiosk_status.nfc_reader` JSON, or null when absent or unreadable. */
export function readerOfStored(raw: string | null): KioskReport['nfcReader'] {
  if (raw === null) return null;
  try {
    const parsed = NfcReaderStatusSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    // An unreadable status row reads as no reader; the next heartbeat replaces it.
    return null;
  }
}

/**
 * The ways a guest can present a pass at this Lobby, from its last heartbeat: a camera that is available,
 * a connected reader the settings use (including keyboard mode), `reader` once a barcode wedge is reported. Never `typed`.
 */
export function kioskWaysOf(report: KioskReport | null, readerInUse: boolean): Way[] {
  if (!report) return [];
  const out = new Set<Way>();
  if (report.camera === 'available') out.add('camera');
  const reader = report.nfcReader;
  if (readerInUse && reader) {
    // A keyboard-mode NFC reader still takes a tap; `reader` waits for a barcode wedge report.
    if (reader.state === 'ready' || reader.state === 'keyboard') out.add('nfc');
  }
  return RANK.filter((w) => out.has(w));
}

/**
 * The tiles of Accepted here, leading with the forms. Provisional until LC0's `acceptedCodesFor` gives
 * per-template kinds: a wallet pass is assumed for every template, a printed one scans by camera or wedge.
 * Never `code` on a Lobby.
 */
export function kioskMediaOf(args: {
  ways: readonly Way[];
  hasPasses: boolean;
  nfcTags: boolean;
}): Media[] {
  const { ways, hasPasses, nfcTags } = args;
  if (!hasPasses || ways.length === 0) return [];
  const out: Media[] = ['wallet'];
  if (ways.includes('nfc') && nfcTags) out.push('tag');
  if (ways.includes('camera') || ways.includes('reader')) out.push('print');
  return out;
}

const HEX = /^#([0-9a-f]{6})$/i;
const SHORT = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;
const RGB = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,[^)]*)?\)$/i;

/** `#rrggbb` from a pass colour (`rgb(r,g,b)`, `#rgb` or `#rrggbb`), else the fallback. */
export function hexOf(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const v = value.trim();
  if (HEX.test(v)) return v.toLowerCase();
  const short = SHORT.exec(v);
  if (short)
    return `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`.toLowerCase();
  const rgb = RGB.exec(v);
  if (!rgb) return fallback;
  const parts = [rgb[1], rgb[2], rgb[3]].map((n) => Number(n));
  if (parts.some((n) => n > 255)) return fallback;
  return `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}
