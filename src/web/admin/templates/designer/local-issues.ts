import type { ValidationIssue } from '@/passkit/types.ts';
import { readBarcode } from '@/shared/designer-ops/apply-more.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { accessLocalIssues } from './access/issues.ts';
import { actionLocalIssues } from './scan/actions/issues.ts';

export const BARCODE_TEXT_EMPTY = 'Enter the barcode text, or pick an input.';

/** True when the barcode is on, takes fixed text, and that text is blank. */
export function barcodeTextMissing(doc: DesignDoc): boolean {
  const s = readBarcode(doc);
  return s.enabled && s.message.kind === 'static' && s.staticMessage.trim() === '';
}

/** Problems the server's dry run cannot see: it only reads the pass the bindings leave behind. */
export function localIssues(doc: DesignDoc): ValidationIssue[] {
  return [
    ...(barcodeTextMissing(doc)
      ? [
          {
            severity: 'error' as const,
            code: 'BARCODE_EMPTY',
            message: BARCODE_TEXT_EMPTY,
            path: 'barcodes.0.message',
          },
        ]
      : []),
    ...accessLocalIssues(doc),
    ...actionLocalIssues(doc),
  ];
}
