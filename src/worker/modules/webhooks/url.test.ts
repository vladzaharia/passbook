import { describe, expect, it } from 'vitest';
import { budgetHostOf, hostOf, maskUrl, normalizeEndpointUrl } from './url.ts';

describe('endpoint url', () => {
  it('keeps a public https url and drops the fragment', () => {
    expect(normalizeEndpointUrl('https://Hooks.Example.com/a/b?x=1#frag', [])).toBe(
      'https://hooks.example.com/a/b?x=1',
    );
  });

  it.each([
    'http://hooks.example.com/a',
    'https://hooks.example.com:8443/a',
    'https://user:pw@hooks.example.com/a',
    'https://127.0.0.1/a',
    'https://[::1]/a',
    'https://intranet/a',
    'https://printer.local/a',
    'https://hooks.example.com/a/../b',
    'not a url',
    'https://hooks.example.com./a',
  ])('refuses %s', (url) => {
    expect(() => normalizeEndpointUrl(url, [])).toThrow();
  });

  it('refuses a platform host and its subdomains', () => {
    expect(() =>
      normalizeEndpointUrl('https://wallet.example.org/x', ['wallet.example.org']),
    ).toThrow();
    expect(() =>
      normalizeEndpointUrl('https://a.wallet.example.org/x', ['wallet.example.org']),
    ).toThrow();
  });

  it('refuses a root-dot host that would slip past a deny list', () => {
    for (const host of ['wallet.example.org.', 'a.wallet.example.org.'])
      expect(() => normalizeEndpointUrl(`https://${host}/x`, ['wallet.example.org'])).toThrow();
  });

  it('shows only the host in logs and audit, and the host plus `/…` to readers', () => {
    const url = 'https://hooks.zapier.com/hooks/catch/123/secretabcd?token=s3cret';
    expect(hostOf(url)).toBe('hooks.zapier.com');
    expect(maskUrl(url)).toBe('hooks.zapier.com/…');
    expect(maskUrl(url)).not.toContain('s3cret');
    expect(maskUrl('https://hooks.example.com/')).toBe('hooks.example.com');
  });
});

describe('budgetHostOf', () => {
  it('shares one key across subdomains of a site', async () => {
    expect(await budgetHostOf('https://a.example.com/x')).toBe('example.com');
    expect(await budgetHostOf('https://b.example.com/y')).toBe(
      await budgetHostOf('https://a.example.com/x'),
    );
    expect(await budgetHostOf('https://a.example.co.uk/')).toBe('example.co.uk');
  });
  it('keeps private-suffix tenants apart', async () => {
    expect(await budgetHostOf('https://a.github.io/')).toBe('a.github.io');
    expect(await budgetHostOf('https://b.github.io/')).not.toBe(
      await budgetHostOf('https://a.github.io/'),
    );
  });
  it.each([
    'https://abc.m.pipedream.net/x',
    'https://acme.n8n.cloud/x',
    'https://hook.eu1.make.com/x',
    'https://acme.webhook.office.com/x',
    'https://acme.inngest.com/x',
  ])('keeps the multi-tenant receiver %s on its full host', async (u) => {
    expect(await budgetHostOf(u)).toBe(new URL(u).hostname);
  });
  it('keys IP literals and localhost as themselves', async () => {
    expect(await budgetHostOf('https://203.0.113.5/')).toBe('203.0.113.5');
    expect(await budgetHostOf('https://[2001:db8::1]/')).toBe('[2001:db8::1]');
    expect(await budgetHostOf('https://localhost/')).toBe('localhost');
  });
});
