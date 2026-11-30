import { describe, expect, it } from 'vitest';
import { resolvePaper } from './paper.ts';
import { paperContent } from './paper-content.ts';
import { EVENT_MANIFEST, EVENT_PASS } from './paper-fixtures.ts';

const SCAN = 'SCANCODE-1234567890';
const URL_CAP = 'https://x.test/p/abcdefghijklmnop12345';

const contentFor = (custom: unknown, pass = EVENT_PASS) =>
  paperContent({
    passJson: pass,
    manifest: EVENT_MANIFEST as never,
    personalization: {},
    design: resolvePaper({ schema: 1, size: 'a4', barcode: 'qr', custom }),
    scanCode: SCAN,
  });

const bound = (edit: unknown) => contentFor({ slots: { s: edit } }).bound ?? {};

describe('paper binding privacy', () => {
  it('never binds the scan code, serial or a barcode message, by any binding type', () => {
    const pass = {
      ...EVENT_PASS,
      barcodes: [
        { format: 'PKBarcodeFormatQR', message: 'MSG-ABCDEFGH-1', messageEncoding: 'utf-8' },
      ],
      auxiliaryFields: [],
    } as never;
    const edits = [
      { text: SCAN },
      { text: `Code ${SCAN}` },
      { text: EVENT_PASS.serialNumber },
      { text: 'MSG-ABCDEFGH-1' },
    ];
    for (const edit of edits) {
      const out = contentFor({ slots: { s: edit } }, pass).bound ?? {};
      expect(JSON.stringify(out)).not.toMatch(/SCANCODE|MSG-ABCDEFGH/);
      expect(JSON.stringify(out)).not.toContain(EVENT_PASS.serialNumber);
    }
  });

  it('never binds a capability URL', () => {
    expect(bound({ text: URL_CAP })).toEqual({});
    expect(bound({ text: 'https://x.test/b/abcdefghijklmnop12345' })).toEqual({});
  });

  it('binds ordinary text and a role', () => {
    expect(bound({ text: 'Hello' })).toEqual({ 'text:Hello': 'Hello' });
    expect(Object.keys(bound({ role: 'title' }))).toEqual(['role:title']);
  });

  it('leaves snapshot roles out', () => {
    expect(bound({ role: 'stamps' })).toEqual({});
    expect(bound({ role: 'balance' })).toEqual({});
  });
});
