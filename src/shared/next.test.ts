import { describe, expect, it } from 'vitest';
import { homeFor, safeNextPath as safeNext } from './next.ts';

describe('safeNext', () => {
  it('keeps same-origin relative paths with query and hash', () => {
    expect(safeNext('/passes/1?x=1#top')).toBe('/passes/1?x=1#top');
    expect(safeNext('/workbench/design#bp&s=abc')).toBe('/workbench/design#bp&s=abc');
    expect(safeNext('/quickstart#sandbox')).toBe('/quickstart#sandbox');
    expect(safeNext('/')).toBe('/');
  });

  it('drops the fragment under /account, plain or encoded', () => {
    expect(safeNext('/account/badges/setup?badge=b1#CODE123')).toBe(
      '/account/badges/setup?badge=b1',
    );
    expect(safeNext('/account/badges/setup?badge=b1%23CODE123')).toBe(
      '/account/badges/setup?badge=b1',
    );
    expect(safeNext('/Account/badges#x')).toBe('/Account/badges');
    expect(safeNext('/account%23CODE')).toBe('/account');
    expect(safeNext('#only')).toBeNull();
  });

  it.each([
    '/anywhere#setupCode=ABCD-1234',
    '/anywhere#SETUPCODE=ABCD-1234',
    '/anywhere%23setupCode=ABCD-1234',
    '/anywhere#%73etupCode=ABCD-1234',
    '/anywhere%2523setupCode=ABCD-1234',
    '/anywhere%2523%2573etupCode=ABCD-1234',
  ])('never lets the setup key ride in %s', (raw) => {
    const out = safeNext(raw);
    expect(out).toBe('/anywhere');
  });

  it('catches a key split by encoding even beside a malformed escape', () => {
    expect(safeNext('/anywhere#setup%43ode=ABCD-1234')).toBe('/anywhere');
    expect(safeNext('/anywhere#%E0%A4%A&setup%43ode=ABCD-1234')).toBe('/anywhere');
  });

  it('drops a setupCode query key anywhere', () => {
    expect(safeNext('/anywhere?a=1&setupCode=ABCD-1234&b=2')).toBe('/anywhere?a=1&b=2');
    expect(safeNext('/anywhere?setup_code=X#keep')).toBe('/anywhere');
  });

  it('keeps a confirm link, so signing in can return to it', () => {
    expect(safeNext('/auth/magic?t=abc_DEF-123')).toBe('/auth/magic?t=abc_DEF-123');
  });

  it.each([
    'https://evil.example/',
    '//evil.example/path',
    '/\\evil.example',
    '\\\\evil.example',
    'javascript:alert(1)',
    'evil.example',
    '/ /x',
    '/a\nb',
    '/\t/evil.example',
    '/a\u00a0b',
    '/../etc',
    '/a/%2e%2e/b',
    '',
    `/${'a'.repeat(600)}`,
  ])('refuses %j', (value) => {
    expect(safeNext(value)).toBeNull();
  });
});

describe('homeFor', () => {
  it('follows a safe next for anyone', () => {
    expect(homeFor(['admin', 'user'], '/passes/1')).toBe('/passes/1');
    expect(homeFor(['user'], '/account')).toBe('/account');
    expect(homeFor(['admin', 'user'], '/')).toBe('/');
  });

  it('sends admins to the console and holders to My passes otherwise', () => {
    expect(homeFor(['admin', 'user'])).toBe('/admin');
    expect(homeFor(['admin'], '//evil.example')).toBe('/admin');
    expect(homeFor(['user'], null)).toBe('/');
    expect(homeFor([], 'https://evil.example/')).toBe('/');
  });
});
