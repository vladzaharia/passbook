import { describe, expect, it } from 'vitest';
import { pickBarcode } from './barcode.ts';

describe('pickBarcode alt text', () => {
  const base = { format: 'PKBarcodeFormatQR', messageEncoding: 'iso-8859-1' };
  it('never shows the full key as human text', () => {
    const b = pickBarcode(
      { barcodes: [{ ...base, message: 'KEY-123', altText: 'KEY-123' }] } as never,
      'ios26' as never,
    );
    expect(b?.altText).toBeUndefined();
  });
  it('keeps other alt text', () => {
    const b = pickBarcode(
      { barcodes: [{ ...base, message: 'KEY-123', altText: 'H6K3 4V5J' }] } as never,
      'ios26' as never,
    );
    expect(b?.altText).toBe('H6K3 4V5J');
  });
});
