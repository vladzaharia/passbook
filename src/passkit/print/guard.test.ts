import { describe, expect, it } from 'vitest';
import { type Credentials, guard } from './guard.ts';

const CODE = 'PK7QM3XRTWA2D5HJN6BV4CEYLZG';
const creds: Credentials = {
  scanCode: 'SCAN-9f8e7d6c',
  serial: '0193a4b2-7c1d-7e00-8000-000000000001',
  barcodeMessages: ['MSG-12345678', null],
  lookup: 'M-48213',
  printCode: CODE,
  capabilityUrls: ['https://wallet.example/p/tok_abcdef123456'],
  tokens: ['tok_join_9988776655'],
};

describe('guard', () => {
  it('lets ordinary text through unchanged', () => {
    expect(guard('Summer Gala 2030', creds)).toBe('Summer Gala 2030');
    expect(guard('Help desk: help@example.com', creds)).toBe('Help desk: help@example.com');
    expect(guard('Hall B/Mezzanine', creds)).toBe('Hall B/Mezzanine');
  });

  it('lets the claim link into the claim QR only', () => {
    const claim = `https://x.example/a#${CODE}`;
    expect(guard(claim, creds, 'claim')).toBe(claim);
    expect(guard(claim, creds, 'text')).toBeUndefined();
    expect(guard(`https://x.example/${CODE}/a#${CODE}`, creds, 'claim')).toBeUndefined();
    expect(guard('https://x.example/p/abcdefgh12', creds, 'claim')).toBeUndefined();
  });

  it('drops empty strings', () => {
    expect(guard('', creds)).toBeUndefined();
    expect(guard('  ', creds)).toBeUndefined();
    expect(guard(undefined, creds)).toBeUndefined();
  });

  it.each([
    ['the scan code', 'Code SCAN-9f8e7d6c'],
    ['the scan code without its hyphen', 'scan9F8E7D6C'],
    ['the serial', 'Ref 0193a4b2-7c1d-7e00-8000-000000000001'],
    ['a barcode message', 'MSG 1234 5678'],
    ['the lookup value', 'Member M-48213'],
    ['the lookup value spaced', 'm 48213'],
    ['a capability URL given', 'Manage: https://wallet.example/p/tok_abcdef123456'],
    ['a token', 'tok_join_9988776655'],
    ['a holder link path', 'wallet.example/p/AbCdEf1234'],
    ['a bundle link', 'https://x.example/b/zzzzzzzz'],
    ['a join link', 'https://x.example/j/abcdefgh'],
    ['the wallet web service', 'https://x.example/wallet/v1/passes/x'],
    ['a claim link', 'https://x.example/a#PK7QM3XRTWA'],
    ['the print code in text', `Code ${CODE}`],
    ['the print code grouped', 'PK7Q M3XR TWA2 D5HJ N6BV 4CEY LZG'],
  ])('refuses %s', (_, value) => {
    expect(guard(value, creds)).toBeUndefined();
  });

  it('lets the print code into code and typed only', () => {
    expect(guard(CODE, creds, 'code')).toBe(CODE);
    expect(guard('PK7Q M3XR TWA2 D5HJ N6BV 4CEY LZG', creds, 'typed')).toBeDefined();
    expect(guard(CODE, creds, 'text')).toBeUndefined();
  });

  it('never lets another credential into the code slot', () => {
    expect(guard('SCAN-9f8e7d6c', creds, 'code')).toBeUndefined();
    expect(guard('M-48213', creds, 'typed')).toBeUndefined();
  });

  it('matches a short credential as a whole token only', () => {
    const short = { lookup: 'A12' };
    expect(guard('Seat A12', short)).toBeUndefined();
    expect(guard('BA123 Gate', short)).toBe('BA123 Gate');
  });
});
