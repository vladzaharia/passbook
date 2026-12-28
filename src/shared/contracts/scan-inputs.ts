import { z } from 'zod';

/**
 * Simultaneous scan inputs (I1). Every input is on when the hardware is there; a setting only turns
 * one off. Absent means `auto`.
 */
export const ScanInputSwitchSchema = z.enum(['auto', 'off']);
export type ScanInputSwitch = z.infer<typeof ScanInputSwitchSchema>;

export const SCAN_INPUT_KEYS = ['camera', 'barcode', 'nfc', 'nfcExternal', 'typed'] as const;
export type ScanInputKey = (typeof SCAN_INPUT_KEYS)[number];

const inputsShape = {
  /** Camera decoding. `off`: the input does not exist. The separate `camera` on/off is only whether it starts live. */
  camera: ScanInputSwitchSchema,
  /** Keyboard wedge or HID scanner, a native barcode engine, broadcast intents. */
  barcode: ScanInputSwitchSchema,
  /** Built-in NFC: Core NFC, Android reader mode, Web NFC. */
  nfc: ScanInputSwitchSchema,
  /** External NFC readers (USB, Bluetooth, keyboard); see `nfc-reader.ts`. */
  nfcExternal: ScanInputSwitchSchema,
  /** The Type field. */
  typed: ScanInputSwitchSchema,
};
/** Reads keep a newer server's key out of the way; writes use `ScanInputsSettingsSchema`. */
export const ScanInputsSettingsReadSchema = z.object(inputsShape).partial();
export const ScanInputsSettingsSchema = z.strictObject(inputsShape).partial();
export type ScanInputsSettings = z.infer<typeof ScanInputsSettingsSchema>;

/** One switch, absent read as `auto`. */
export const inputSwitchOf = (
  inputs: ScanInputsSettings | undefined,
  key: ScanInputKey,
): ScanInputSwitch => inputs?.[key] ?? 'auto';
