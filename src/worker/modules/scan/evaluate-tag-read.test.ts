import { describe, expect, it } from 'vitest';
import { tagReadOf } from './evaluate-tag.ts';

const env = { PUBLIC_BASE_URL: 'https://passbook.mobile', REDIRECT_HOSTS: 'old.wallet.test' };

describe('tagReadOf', () => {
  it('names a complete UID read', () => {
    expect(tagReadOf({ tech: 'a', source: 'native', uid: '04a1b2c3d4e5f6' }, env)).toEqual({
      uid: '04a1b2c3d4e5f6',
    });
  });

  it.each([
    'https://passbook.mobile/t/key?p=short',
    'https://old.wallet.test/t/key?m=broken',
    'http://passbook.mobile/t/key',
    'https://passbook.mobile/t/key',
  ])('reserves a damaged secure URL before UID and code classification', (value) => {
    const read = { tech: 'a', source: 'native', ndef: { type: 'U', value } } as const;
    expect(tagReadOf(read, env)).toEqual({ sun: true });
    expect(tagReadOf({ ...read, uid: '04a1b2c3d4e5f6' }, env)).toEqual({ sun: true });
  });

  it('preserves written Basic links and unrelated origins', () => {
    const uid = '04a1b2c3d4e5f6';
    const read = { tech: 'a', source: 'native' } as const;
    const basic = { type: 'U', value: 'https://passbook.mobile/t/AbCdEfGhIjKlMnOpQrStUv' } as const;
    expect(tagReadOf({ ...read, uid, ndef: basic }, env)).toEqual({ uid });
    const ordinary = { type: 'U', value: 'https://example.test/t/key?p=short' } as const;
    expect(tagReadOf({ ...read, ndef: ordinary }, env)).toEqual({ code: ordinary.value });
  });

  it('treats an incomplete read as no read', () => {
    expect(
      tagReadOf({ tech: 'a', source: 'native', uid: '04a1b2c3d4e5f6', incomplete: true }, env),
    ).toBeNull();
  });
});
