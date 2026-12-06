import { describe, expect, it } from 'vitest';
import { DEMO_PRINT_CODE } from '../../shared/print-code.ts';
import { DEMO_QUAD_CODE } from '../../shared/quad-code.ts';
import { type Credentials, guard } from './guard.ts';

const CODE = DEMO_PRINT_CODE;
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
    expect(guard('https://x.example/p/abcdefghabcdefgh12', creds, 'claim')).toBeUndefined();
    expect(guard(`https://x.example/a#${CODE.slice(0, 20)}`, creds, 'claim')).toBeUndefined();
    expect(guard(`https://x.example/a#${CODE}K`, creds, 'claim')).toBeUndefined();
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
    ['a tok_ value', 'tok_join_9988776655'],
    ['a holder link path', 'wallet.example/p/AbCdEf1234AbCdEf1234AbCd'],
    ['a bundle link', 'https://x.example/b/zzzzzzzzzzzzzzzzzzzzzz'],
    ['a join link', 'https://x.example/j/abcdefghabcdefghabcdef'],
    ['an invite link', 'https://x.example/invite/abcdefghabcdefghabcdef'],
    ['the wallet web service', 'https://x.example/wallet/v1/passes/x'],
    ['a claim link', `https://x.example/a#${CODE.slice(0, 11)}`],
    ['the print code in text', `Code ${CODE}`],
    ['the print code grouped', CODE.replace(/(.{4})/g, '$1 ').trim()],
  ])('refuses %s', (_, value) => {
    expect(guard(value, creds)).toBeUndefined();
  });

  it('lets the print code into the symbol only and the QuadCode into typed', () => {
    expect(guard(CODE, creds, 'code')).toBe(CODE);
    expect(guard(DEMO_QUAD_CODE, creds, 'typed')).toBe(DEMO_QUAD_CODE);
    expect(guard(CODE, creds, 'typed')).toBeUndefined();
    expect(guard(CODE.replace(/(.{4})/g, '$1 ').trim(), creds, 'typed')).toBeUndefined();
    expect(guard(CODE, creds, 'text')).toBeUndefined();
  });

  it('never lets another credential into the code slot', () => {
    expect(guard('SCAN-9f8e7d6c', creds, 'code')).toBeUndefined();
    expect(guard('M-48213', creds, 'typed')).toBeUndefined();
  });

  it.each([
    ['fullwidth digits', 'Member M-\uFF14\uFF18\uFF12\uFF11\uFF13'],
    ['a zero-width space', 'Member M-482\u200B13'],
    ['a soft hyphen', 'Member M\u00AD48213'],
    ['a Unicode hyphen', 'Member M\u201048213'],
    ['an en dash', 'Member M\u201348213'],
    ['an accent', 'Member M\u0301-48213'],
    ['fullwidth letters', 'Code \uFF33\uFF23\uFF21\uFF2E-9f8e7d6c'],
  ])('refuses a credential written with %s', (_, value) => {
    expect(guard(value, creds)).toBeUndefined();
  });

  it('matches an all-digit credential between digit boundaries only', () => {
    const digits = { lookup: '10234' };
    expect(guard('Call 555-102-3412', digits)).toBe('Call 555-102-3412');
    expect(guard('Room 210234', digits)).toBe('Room 210234');
    expect(guard('Member 10234', digits)).toBeUndefined();
    expect(guard('Member 10 234', digits)).toBeUndefined();
    expect(guard('No.10234A', digits)).toBeUndefined();
  });

  it('sees an all-digit credential through comma and apostrophe grouping', () => {
    const digits = { lookup: '40012345' };
    for (const v of [
      'Member 40,012,345',
      "Member 40'012'345",
      'Member 40\u2019012\u2019345',
      'Member 40\uFF0C012\uFF0C345',
      'Member 40\uFE50012\uFE50345',
      'Member 40\uFF07012\uFF07345',
      'Member 40\u2018012\u2018345',
      'Member 40\u02BC012\u02BC345',
      'Member 40\u2032012\u2032345',
      'Member 40\u066C012\u066C345',
    ])
      expect(guard(v, digits)).toBeUndefined();
    expect(guard('Room 1,240,012,345', digits)).toBe('Room 1,240,012,345');
  });

  it('compares credentials to the code by equality in code and typed', () => {
    const short = { lookup: 'TWA2', printCode: CODE };
    expect(guard(CODE, short, 'code')).toBe(CODE);
    expect(guard('PK7Q M3XR TWA2 D5HJ', short, 'typed')).toBeDefined();
    expect(guard('twa-2', short, 'code')).toBeUndefined();
    expect(guard('TWA2', short, 'typed')).toBeUndefined();
  });

  it('takes a capability path only in the real route shapes', () => {
    for (const ok of ['Hall A/B/Center Stage', 'Gate D/Terrace', 'Area T/Mezzanine-North', 'P/Pre'])
      expect(guard(ok, {})).toBe(ok);
    for (const bad of [
      '/p/AbCdEf1234AbCdEf1234AbCd',
      'x.example/t/abcdefghabcdefghabcdef',
      'x.example/d/abcdefghabcdefghabcdef/pass',
      'x.example/preview/abcdefghabcdefghabcdef',
      'x.example/w/i/abc',
      'x.example/wallet/v1/passes',
      'x.example\uFF0Fp\uFF0FAbCdEf1234AbCdEf1234AbCd',
    ])
      expect(guard(bad, {}), bad).toBeUndefined();
  });

  it('matches a short credential as a whole token only', () => {
    const short = { lookup: 'A12' };
    expect(guard('Seat A12', short)).toBeUndefined();
    expect(guard('BA123 Gate', short)).toBe('BA123 Gate');
  });

  it.each([
    ['a holder link', 'x.example/p/AbCdEf1234Ab'],
    ['a join link', 'x.example/join/AbCdEf1234Ab'],
    ['an invitation link', `x.example/invite#d_${'a'.repeat(32)}`],
    ['an unprefixed invitation link', `x.example/invite#${'a'.repeat(43)}`],
    ['a bundle link', 'x.example/b/AbCdEf1234Ab'],
    ['a device link', 'x.example/d/AbCdEf1234Ab'],
    ['a preview link', 'x.example/preview/AbCdEf1234Ab'],
    ['a claim fragment', `x.example/a#${CODE.slice(0, 8)}`],
    ['the web service', 'x.example/wallet/v1/devices/abc'],
    ['a pairing fragment', 'x.example/scan#pair=abc123'],
    ['a ?t= token', 'x.example/x?t=abc'],
    ['a ?sig= token', 'x.example/x?id=1&sig=abc'],
    ['a ?code= token', 'x.example/x?code=abc'],
    ['a scanner token', 'use wls_abcDEF123'],
    ['a try token', 'pbtry_abcDEF123.xyz'],
    ['a live pb_ value', 'pb_live_abcDEF123'],
  ])('drops %s', (_, text) => {
    expect(guard(text, {}), text).toBeUndefined();
  });

  it('counts a path token from 12 characters, not 16', () => {
    expect(guard('x.example/p/abcdefghijkl', {})).toBeUndefined();
    expect(guard('Hall A/B/Centre', {})).toBe('Hall A/B/Centre');
  });

  it('sees through Cyrillic and Greek look-alike letters', () => {
    const lookup = { lookup: 'ABC-KEM-7' };
    expect(guard('Ref \u0410\u0412\u0421\u041A\u0415\u041C7', lookup)).toBeUndefined();
    expect(guard('Ref \u0391\u0392C \u039A\u0395\u039C 7', lookup)).toBeUndefined();
    expect(guard('Ref ABD-KEM-7', lookup)).toBe('Ref ABD-KEM-7');
  });

  it.each(['.', '/', '_', '\u00b7'])('strips %s between the halves of a credential', (sep) => {
    const scan = { scanCode: 'SCANTOKEN9F8E' };
    expect(guard(`Ref SCANTOKEN${sep}9F8E`, scan)).toBeUndefined();
    expect(guard(`Ref SCAN${sep}TOKEN${sep}9F8E`, scan)).toBeUndefined();
  });

  it('joins tokens across whitespace for a credential under four characters', () => {
    const short = { lookup: 'AB1' };
    expect(guard('Seat A B 1', short)).toBeUndefined();
    expect(guard('Seat A.B.1', short)).toBeUndefined();
    expect(guard('Seat AB 2', short)).toBe('Seat AB 2');
    expect(guard('Seat A B 12', short)).toBe('Seat A B 12');
  });
});
