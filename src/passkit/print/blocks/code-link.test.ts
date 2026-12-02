import { describe, expect, it } from 'vitest';
import { CODE_FIELD_LINKS, linkIssues, resolveCodeLink } from './code-link.ts';
import { Block } from './schema.ts';

const o = { orgSite: 'https://acme.example', isCredential: (v: string) => v.includes('SECRET') };

describe('field links to a code', () => {
  it('ships dark', () => {
    expect(CODE_FIELD_LINKS).toBe(false);
  });
  it('resolves an https URL on the org site', () => {
    expect(resolveCodeLink('https://acme.example/map', o)).toBe('https://acme.example/map');
    expect(resolveCodeLink(' https://www.acme.example/a/b ', o)).toBe(
      'https://www.acme.example/a/b',
    );
    expect(resolveCodeLink('https://tickets.acme.example/', o)).toBe(
      'https://tickets.acme.example/',
    );
  });
  it.each([
    ['http', 'http://acme.example/map'],
    ['another host', 'https://evil.example/map'],
    ['a look-alike host', 'https://notacme.example/map'],
    ['userinfo', 'https://u:p@acme.example/map'],
    ['a port', 'https://acme.example:8443/map'],
    ['a query', 'https://acme.example/map?x=1'],
    ['a fragment', 'https://acme.example/map#x'],
    ['a pass token path', 'https://acme.example/p/abcdefghijklmnop'],
    ['the claim link', 'https://acme.example/a#ABCDEFGHJK'],
    ['a credential value', 'https://acme.example/SECRET'],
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
