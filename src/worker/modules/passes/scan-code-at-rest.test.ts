import { afterEach, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import type { PassJson } from '../../../passkit/types.ts';
import { sha256Hex } from '../../platform/ids.ts';
import {
  canonicalScanCode,
  openPassJson,
  rosterHashOfColumn,
  SCAN_CODE_SENTINEL,
  scanCodeDigest,
  stripScanCode,
  toStoredPassJson,
} from './scan-code-at-rest.ts';

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const json = {
  barcodes: [{ format: 'PKBarcodeFormatQR', message: CODE, messageEncoding: 'iso-8859-1' }],
  generic: { primaryFields: [{ key: 'k', label: 'Code', value: `n ${CODE.toLowerCase()} n` }] },
  nfc: { message: CODE },
} as unknown as PassJson;

afterEach(() => {
  setAtRest();
});

describe('scan code at rest, redaction off', () => {
  it('digests the code and passes the JSON through', async () => {
    setAtRest({ redact: false });
    expect(await scanCodeDigest(CODE)).toBe(await sha256Hex(CODE));
    expect(toStoredPassJson(json, CODE)).toBe(json);
    expect(openPassJson(json, CODE)).toBe(json);
    expect(await rosterHashOfColumn(CODE)).toBe((await sha256Hex(CODE)).slice(0, 32));
  });

  it('refuses a value that is not a scan code', () => {
    expect(() => canonicalScanCode('short')).toThrowError(
      expect.objectContaining({ code: 'SCAN_CODE_INVALID' }),
    );
  });
});

describe('scan code at rest, switches on', () => {
  it('digests the canonical code', async () => {
    setAtRest();
    const digest = await sha256Hex(CODE);
    expect(await scanCodeDigest(CODE)).toBe(digest);
    expect(await scanCodeDigest(CODE.toLowerCase())).toBe(digest);
    expect(await rosterHashOfColumn(digest)).toBe(digest.slice(0, 32));
  });

  it('replaces the code everywhere, case-insensitively, and opens back', () => {
    setAtRest({ redact: true });
    const stored = toStoredPassJson(json, CODE);
    const text = JSON.stringify(stored);
    expect(text).not.toMatch(new RegExp(CODE, 'i'));
    expect(text).toContain(SCAN_CODE_SENTINEL);
    expect(stored.barcodes?.[0]?.message).toBe(SCAN_CODE_SENTINEL);
    expect(JSON.stringify(stripScanCode(stored))).not.toContain(SCAN_CODE_SENTINEL);
    expect(JSON.stringify(openPassJson(stored, CODE))).toContain(CODE);
  });

  it('refuses JSON that already holds the sentinel', () => {
    setAtRest({ redact: true });
    const planted = { ...json, description: SCAN_CODE_SENTINEL } as unknown as PassJson;
    expect(() => toStoredPassJson(planted, CODE)).toThrowError(
      expect.objectContaining({ code: 'SCAN_CODE_RESERVED' }),
    );
  });
});
