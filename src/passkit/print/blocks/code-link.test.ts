import { describe, expect, it } from 'vitest';
import { CODE_FIELD_LINKS, linkIssues, resolveCodeLink } from './code-link.ts';
import { Block } from './schema.ts';

const o = { orgSite: 'https://acme.example', isCredential: (v: string) => v.includes('SECRET') };

describe('field links to a code', () => {
  it('ships dark', () => {
    expect(CODE_FIELD_LINKS).toBe(false);
  });
  it('resolves an https URL on the exact org host', () => {
    expect(resolveCodeLink('https://acme.example/map', o)).toBe('https://acme.example/map');
    expect(resolveCodeLink(' https://acme.example/a/b-c_d.e ', o)).toBe(
      'https://acme.example/a/b-c_d.e',
    );
    expect(resolveCodeLink('https://acme.example:443/map', o)).toBe('https://acme.example/map');
  });
  it('admits a subdomain only when the org lists it', () => {
    const url = 'https://tickets.acme.example/';
    expect(resolveCodeLink(url, o)).toBeUndefined();
    expect(resolveCodeLink(url, { ...o, subdomains: ['tickets.acme.example'] })).toBe(url);
    expect(resolveCodeLink(url, { ...o, subdomains: ['other.acme.example'] })).toBeUndefined();
    // A listed host outside the org's site is not a subdomain of it.
    expect(
      resolveCodeLink('https://evil.example/', { ...o, subdomains: ['evil.example'] }),
    ).toBeUndefined();
  });
  it('never admits a sibling tenant of a shared-hosting parent', () => {
    const shared = { ...o, orgSite: 'https://github.io' };
    expect(resolveCodeLink('https://attacker.github.io/a', shared)).toBeUndefined();
    expect(resolveCodeLink('https://github.io/a', shared)).toBe('https://github.io/a');
  });
  it.each([
    ['http', 'http://acme.example/map'],
    ['another host', 'https://evil.example/map'],
    ['a look-alike host', 'https://notacme.example/map'],
    ['a suffix host', 'https://acme.example.evil.net/map'],
    ['a trailing-dot host', 'https://acme.example./map'],
    ['an IDN look-alike', 'https://acmé.example/map'],
    ['userinfo', 'https://u:p@acme.example/map'],
    ['userinfo hiding the host', 'https://evil.example@acme.example/map'],
    ['a port', 'https://acme.example:8443/map'],
    ['a query', 'https://acme.example/map?x=1'],
    ['a bare query mark', 'https://acme.example/map?'],
    ['a fragment', 'https://acme.example/map#x'],
    ['a bare fragment mark', 'https://acme.example/map#'],
    ['a pass token path', 'https://acme.example/p/abcdefghijklmnop'],
    ['the claim link', 'https://acme.example/a#ABCDEFGHJK'],
    ['a credential value', 'https://acme.example/SECRET'],
    ['a credential segment', 'https://acme.example/m/SECRET/x'],
    ['a newline splitting a credential', 'https://acme.example/m/SEC\nRET'],
    ['a newline inside the path', 'https://acme.example/m/ab\ncd'],
    ['a tab', 'https://acme.example/m/a\tb'],
    ['a space', 'https://acme.example/m/a b'],
    ['a percent-encoded credential', 'https://acme.example/%53ECRET'],
    ['a percent-encoded path', 'https://acme.example/a%20b'],
    ['a percent-encoded host', 'https://acme%2eexample/map'],
    ['an email in the path', 'https://acme.example/members/ada.lovelace@example.com'],
    ['an encoded email in the path', 'https://acme.example/members/ada%40example.com'],
    ['a redirect to another site', 'https://acme.example/redirect/https://evil.net'],
    ['an encoded double slash', 'https://acme.example/%2F%2Fevil.net'],
    ['a double slash', 'https://acme.example//evil.net'],
    ['a backslash', 'https://acme.example\\evil.net'],
    ['a path past the cap', `https://acme.example/${'a/'.repeat(60)}`],
    ['text', 'not a link'],
    ['javascript', 'javascript:alert(1)'],
    ['too long', `https://acme.example/${'a'.repeat(200)}`],
  ])('refuses %s', (_name, value) => {
    expect(resolveCodeLink(value, o)).toBeUndefined();
  });
  it('refuses everything without an org site', () => {
    expect(
      resolveCodeLink('https://acme.example/map', { ...o, orgSite: undefined }),
    ).toBeUndefined();
  });
});

describe('field link save check', () => {
  const b = Block.parse({ id: 'q', kind: 'code', link: { field: 'map' } });
  const run = (enabled: boolean, c: object) => {
    const got: string[] = [];
    linkIssues(
      { error: (code) => got.push(code), fieldCarries: () => undefined, ...c },
      b,
      'p',
      enabled,
    );
    return got;
  };
  it('does nothing while dark', () => {
    expect(run(false, { knownFields: new Set() })).toEqual([]);
  });
  it('names a field the template lacks and a field that carries a credential', () => {
    expect(run(true, { knownFields: new Set(['x']) })).toEqual(['PAPER_BLOCK_BIND']);
    expect(run(true, { fieldCarries: () => 'scan' })).toEqual(['PAPER_BLOCK_CODE']);
    expect(run(true, { knownFields: new Set(['map']) })).toEqual([]);
  });
});
