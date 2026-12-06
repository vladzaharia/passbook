import { describe, expect, it } from 'vitest';
import { POLARIS_SIGN_IN_HREF, parsePairQr } from './pair-qr.ts';

describe('parsePairQr', () => {
  it('reads a bare code, grouped or lower case', () => {
    expect(parsePairQr('K7QH2M9XTR')).toBe('K7QH2M9XTR');
    expect(parsePairQr(' k7qh2-m9xtr ')).toBe('K7QH2M9XTR');
  });
  it('reads a link carrying #pair=', () => {
    expect(parsePairQr('https://passbook.mobile/scan#pair=K7QH2M9XTR')).toBe('K7QH2M9XTR');
    expect(parsePairQr('/scan#pair=k7qh2m9xtr')).toBe('K7QH2M9XTR');
  });
  it('refuses junk', () => {
    for (const junk of [
      '',
      'hello',
      'K7QH2M9XT',
      'K7QH2M9XTRZ',
      'https://passbook.mobile/scan',
      'https://passbook.mobile/scan#pair=',
      'https://example.test/?pair=K7QH2M9XTR',
      'a'.repeat(300),
    ])
      expect(parsePairQr(junk), junk).toBeNull();
  });
  it('signs a manager in through Polaris ID and returns to the scanner', () => {
    expect(POLARIS_SIGN_IN_HREF).toBe('/auth/oidc/start?next=%2Fscan');
  });
});
