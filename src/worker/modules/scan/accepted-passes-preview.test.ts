import { describe, expect, it } from 'vitest';
import type { PassJson } from '../../../passkit/types.ts';
import { PREVIEW_SCAN_CODE } from '../templates/build-check.ts';
import { previewCodes } from './accepted-passes.ts';

const sample = {
  serialNumber: 'SER-REAL',
  webServiceURL: 'https://x.test/w',
  barcode: { format: 'PKBarcodeFormatQR', message: 'REAL-CODE', altText: 'REAL-CODE' },
  barcodes: [{ format: 'PKBarcodeFormatQR', message: 'REAL-CODE' }],
  nfc: { message: 'TAG-PAYLOAD-123', encryptionPublicKey: 'KEY' },
} as unknown as PassJson;

describe('previewCodes', () => {
  it('leaves no real code, serial, link or tag payload in the sample', () => {
    const text = JSON.stringify(previewCodes(sample));
    for (const gone of ['REAL-CODE', 'SER-REAL', 'x.test', 'TAG-PAYLOAD-123', '"nfc"'])
      expect(text).not.toContain(gone);
    expect(text).toContain(PREVIEW_SCAN_CODE);
  });
});
