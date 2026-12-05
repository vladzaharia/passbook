/**
 * Web Bluetooth has no native layer, so the page's codec builds frames and refuses every escape (`6B`)
 * payload but these read-only ones: firmware, battery, communication mode read, standby option read.
 * Our page code never sends a key, auth-mode, standby, UI, keyboard or host-interface command; the apps
 * configure readers. This set binds honest code only: script injected into `/scan` holds the same granted
 * device. The control is the strict CSP and Trusted Types `/scan` ships (accepted residual risk R7).
 */
export const WEB_BLUETOOTH_ESCAPES = [
  'E000001800', // firmware version
  'E000005200', // battery
  'E000007700', // communication mode read
  'E000005000', // standby option read
] as const;
/** CCID message types the Web Bluetooth codec may frame: power on (`62`), power off (`63`), slot status (`65`), XfrBlock (`6F`, APDU allow-list applies). `6B` goes only through the escape set. */
export const WEB_BLUETOOTH_CCID_MESSAGES = ['62', '63', '65', '6F'] as const;

export const isWebBluetoothEscapeAllowed = (hex: string): boolean =>
  (WEB_BLUETOOTH_ESCAPES as readonly string[]).includes(hex.toUpperCase());
