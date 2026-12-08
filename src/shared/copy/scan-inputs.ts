import type { ScanInputKey } from '../contracts/scan-inputs.ts';

/** Scanner words for the simultaneous inputs (I1). */
export const SCAN_INPUTS_COPY = {
  label: {
    camera: 'Camera',
    barcode: 'Barcode scanner',
    nfc: 'NFC',
    nfcExternal: 'NFC reader',
    typed: 'Type',
  } satisfies Record<ScanInputKey, string>,
  startWithCamera: 'Start with camera',
} as const;
