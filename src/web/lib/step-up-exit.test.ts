import { describe, expect, it } from 'vitest';
import { allowedStartUrl, stepUpHref } from './step-up-exit.ts';

describe('step-up start allowlist', () => {
  it('accepts the two start paths with their query', () => {
    expect(allowedStartUrl('/auth/oidc/start?prompt=login&max_age=0&next=%2Fx')).toBe(
      '/auth/oidc/start?prompt=login&max_age=0&next=%2Fx',
    );
    expect(allowedStartUrl('/auth/breakglass?next=%2Fadmin')).toBe(
      '/auth/breakglass?next=%2Fadmin',
    );
  });

  it.each([
    undefined,
    '',
    '//evil.example/auth/oidc/start',
    '/\\evil.example',
    'https://evil.example/auth/oidc/start',
    'http://localhost/auth/oidc/start',
    '/auth/oidc/start/..',
    '/auth/oidc/start/',
    '/auth/oidc/../oidc/start',
    '/auth/oidc/start%2f..%2f..%2fevil',
    '/%61uth/oidc/start',
    '/auth/oidc/start%00',
    '/auth/oidc/startx',
    '/auth/step-up?next=x',
    '/api/v1/session',
    '/auth/sso/acme/start',
    'javascript:alert(1)',
    '/auth/oidc/start\n.evil',
  ])('refuses %j', (url) => {
    expect(allowedStartUrl(url)).toBeNull();
  });

  it('sends a refused URL to the default start, and keeps next on the page', () => {
    expect(
      new URL(stepUpHref('/auth/oidc/start?prompt=login', '/x'), 'http://h').searchParams.get(
        'max_age',
      ),
    ).toBe('0');
    const href = new URL(stepUpHref('//evil.example', '/admin/x?y=1'), 'http://h');
    expect(href.pathname).toBe('/auth/oidc/start');
    expect(href.searchParams.get('max_age')).toBe('0');
    expect(href.searchParams.get('next')).toBe('/admin/x?y=1');
    expect(
      new URL(stepUpHref('/auth/breakglass', '//evil'), 'http://h').searchParams.get('next'),
    ).toBe('/');
  });
});
