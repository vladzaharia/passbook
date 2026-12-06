import { describe, expect, it } from 'vitest';
import type { OrgBrand } from '../../shared/contracts/brand.ts';
import { supportCode } from '../../shared/support-code.ts';
import { renderErrorPage } from './error-page.tsx';
import { renderNotFoundPage } from './pass-page.tsx';

const requestId = 'req-0123456789abcdef';
const now = Date.UTC(2026, 11, 5, 22, 53);
const brand = { name: 'Northwind <b>', supportEmail: 'help@northwind.test' } as OrgBrand;

const pages = {
  '404': () => renderErrorPage({ status: 404, nonce: 'n', requestId, now }),
  '403': () => renderErrorPage({ status: 403, nonce: 'n', requestId, now }),
  '429': () => renderErrorPage({ status: 429, nonce: 'n', requestId, now, retryAfter: 60 }),
  '500': () => renderErrorPage({ status: 500, nonce: 'n', requestId, now }),
  '503': () => renderErrorPage({ status: 503, nonce: 'n', requestId, now }),
  gone: () => renderNotFoundPage('n', undefined, { what: 'pass', requestId, now }),
} as const;

const SLUG: Record<string, string> = {
  '404': 'not-found',
  '403': 'not-allowed',
  '429': 'too-many',
  '500': 'our-fault',
  '503': 'back-soon',
  gone: 'gone',
};

describe.each(Object.entries(pages))('SSR error card: %s', (name, render) => {
  const html = render();
  it('is the standard error card with its still', () => {
    expect(html).toContain('class="ec"');
    expect(html).toContain(`data-slug="${SLUG[name]}"`);
    expect(html).toContain('data-audience="holder"');
    expect(html).toMatch(/<h1 class="ec-title" id="ec-title">[^<]+<\/h1>/);
    expect(html).toMatch(/src="\/error-stills\/[a-z-]+-light-narrow\.png"/);
    expect(html).toContain('<details class="ec-details">');
    expect(html).not.toContain('data-js');
  });
  it('shows the support code and nothing internal', () => {
    expect(html).toContain(`<b dir="ltr">${supportCode(requestId)}</b>`);
    expect(html).toContain('Dec 5, 2026');
    expect(html).not.toMatch(/stack|Error:|at \w+ \(/);
  });
  it('has no inline style or script', () => {
    expect(html).not.toMatch(/\sstyle=/);
    expect(html).not.toMatch(/<script(?![^>]*\ssrc=)(?![^>]*nonce=)/);
    expect(html).not.toMatch(/\son[a-z]+=/);
    expect(html).toMatch(/<style nonce="n">/);
  });
});

describe('SSR error card: branded', () => {
  const html = renderErrorPage({ status: 404, nonce: 'n', brand, requestId, now });
  it('names the org, escaped, and offers its contact', () => {
    expect(html).toContain('<b>Northwind &lt;b&gt;</b>');
    expect(html).toContain('href="mailto:help@northwind.test"');
    expect(html).toContain('Contact Northwind &lt;b&gt;');
    expect(html).not.toContain('Northwind <b>');
  });
  it('says who to ask when the org has no contact', () => {
    const bare = renderErrorPage({ status: 404, nonce: 'n', requestId, now });
    expect(bare).toContain('Ask whoever issued your pass.');
  });
  it('drops an unsafe support link', () => {
    const bad = { ...brand, supportUrl: 'javascript:alert(1)' } as OrgBrand;
    expect(renderErrorPage({ status: 404, nonce: 'n', brand: bad })).not.toContain('javascript:');
  });
});

describe('SSR error card: details left out when unknown', () => {
  it('has no support code without a request id', () => {
    const html = renderErrorPage({ status: 500, nonce: 'n' });
    expect(html).not.toContain('Support code');
    expect(html).not.toContain('<dt>Time</dt>');
  });
});

describe('SSR error card: words that fit a page with no script', () => {
  it.each([502, 504])('%i says to try again, not that the page does', (status) => {
    const html = renderErrorPage({ status, nonce: 'n', requestId, now });
    expect(html).toContain('Try again in a minute.');
    expect(html).not.toContain('by itself');
  });
});

describe('SSR error card: back and support actions', () => {
  it('sends back to the holder home', () => {
    const html = renderErrorPage({ status: 404, nonce: 'n', requestId, now });
    expect(html).toMatch(/<a class="ec-btn" data-kind="secondary" data-action="back" href="\/">/);
  });
  it('links support to the org contact, and omits it without one', () => {
    const withContact = renderErrorPage({ status: 451, nonce: 'n', brand, requestId, now });
    expect(withContact).toMatch(/data-action="support" href="mailto:help@northwind\.test"/);
    const without = renderErrorPage({ status: 451, nonce: 'n', requestId, now });
    expect(without).not.toContain('data-action="support"');
  });
  it('gives no support link for an address that carries a query', () => {
    const odd = { ...brand, supportEmail: 'help@northwind.test?cc=x@evil.test' } as OrgBrand;
    const html = renderErrorPage({ status: 451, nonce: 'n', brand: odd, requestId, now });
    expect(html).not.toContain('data-action="support"');
    expect(html).not.toContain('mailto:');
  });
});
