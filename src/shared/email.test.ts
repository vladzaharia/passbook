import { describe, expect, it } from 'vitest';
import { isExampleAddress, maskEmail, normalizeEmail, strictEmail } from './email.ts';

describe('normalizeEmail', () => {
  it('trims, lower-cases and applies NFC', () => {
    expect(normalizeEmail('  Alex.Morgan+Gym@Example.COM ')).toBe('alex.morgan+gym@example.com');
    expect(normalizeEmail('é@example.com')).toBe('é@example.com');
  });
});

describe('strictEmail', () => {
  it('accepts bare addr-specs', () => {
    expect(strictEmail(' A@Example.com ')).toBe('a@example.com');
  });
  it.each([
    '',
    'a',
    'a@b',
    'Name <a@b.co>',
    '"a b"@example.com',
    'a@b.co, c@d.co',
    'a@@b.co',
    42,
    null,
  ])('rejects %j', (value) => {
    expect(strictEmail(value)).toBeNull();
  });
  it('enforces length limits', () => {
    expect(strictEmail(`${'a'.repeat(65)}@example.com`)).toBeNull();
    expect(strictEmail(`a@${'b'.repeat(250)}.com`)).toBeNull();
  });
});

describe('maskEmail', () => {
  it('keeps the first letter of the name and the host and the ending', () => {
    expect(maskEmail('anna@gmail.com')).toBe('a•••@g•••.com');
    expect(maskEmail(' Anna@Mail.Example.CO.uk ')).toBe('a•••@m•••.uk');
  });
  it('keeps a one-character name whole and drops an astral first character', () => {
    expect(maskEmail('a@b.co')).toBe('a•••@b•••.co');
    expect(maskEmail('\u{1F600}x@\u{1F601}y.com')).toBe('•••@•••.com');
  });
  it('masks an IDN name on its Unicode label and shows top-level label as ASCII', () => {
    expect(maskEmail('jörg@münchen.example')).toBe('j•••@m•••.example');
    expect(maskEmail('jo@host.münchen')).toBe('j•••@h•••.xn--mnchen-3ya');
  });
  it('drops a trailing dot, an empty label and a mask lookalike', () => {
    expect(maskEmail('•x@y.com.')).toBe('•••@y•••.com');
  });
  it('masks everything when there is no address to split', () => {
    expect(maskEmail('nope')).toBe('•••');
    expect(maskEmail('@x.co')).toBe('•••');
  });
});

describe('isExampleAddress', () => {
  it('accepts only example.com itself', () => {
    expect(isExampleAddress('Colleague@Example.com')).toBe(true);
    for (const bad of [
      'a@example.org',
      'a@mail.example.com',
      'a@example.com.evil.test',
      'a@evilexample.com',
      'a@example.com@evil.test',
      'example.com',
      '',
    ])
      expect(isExampleAddress(bad), bad).toBe(false);
  });
});
