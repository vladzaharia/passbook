import { describe, expect, it } from 'vitest';
import { redactString } from './redact.ts';

const CODE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const grouped = (sep: string) =>
  `${CODE.replace(/(.{4})/g, `$1${sep}`).trim()}`.replace(/[\s-]$/, '');

describe('redactString on a scan code', () => {
  it('hides an unseparated code in either case', () => {
    expect(redactString(`code ${CODE}`)).toBe('code [redacted code]');
    expect(redactString(`code ${CODE.toLowerCase()}`)).toBe('code [redacted code]');
  });

  it('hides an uppercase code grouped by fours', () => {
    expect(redactString(`x ${grouped(' ')} y`)).toBe('x [redacted code] y');
    expect(redactString(grouped('-'))).toBe('[redacted code]');
  });

  it('leaves ordinary sentences alone', () => {
    for (const text of [
      'this will make sure that they go',
      'scan code for the pass',
      'Please check that every member has a valid pass before the doors open',
      'the quick brown fox jumps over the lazy dog',
      'pass card not found in this organization today',
    ])
      expect(redactString(text)).toBe(text);
  });
});
