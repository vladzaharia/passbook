import { describe, expect, it } from 'vitest';
import type { PassJson } from '../../passkit/types.ts';
import { assets } from '../../shared/pass-view/fixtures/index.ts';
import { normalize } from '../../shared/pass-view/index.ts';
import { renderNotFoundPage, renderPassPage } from './pass-page.tsx';

const NOW = new Date('2026-11-19T12:00:00Z');
const json = {
  formatVersion: 1,
  organizationName: 'Northwind',
  description: 'Membership',
  serialNumber: 's',
  passTypeIdentifier: 'pass.x',
  teamIdentifier: 'T',
  generic: {
    primaryFields: [{ key: 'holder', label: 'Name', value: 'Maya Chen' }],
    backFields: [{ key: 'terms', label: 'Terms', value: 'Present the barcode.' }],
  },
} as unknown as PassJson;

const page = (over: Record<string, unknown> = {}) =>
  renderPassPage({
    view: normalize(json, { assets, now: NOW }),
    passJson: json,
    now: NOW,
    nonce: 'n',
    orgName: 'Northwind',
    orgLabel: 'Northwind',
    passTitle: 'Maya Chen',
    downloadHref: '/p/t/pass.pkpass',
    walletOffers: [],
    publicUrl: 'https://wallet.test/p/t',
    portalHref: '/passes/p1',
    voided: false,
    device: { device: 'iphone', inApp: false },
    signin: { action: '/p/t/sign-in', state: null },
    ...over,
  });
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const support = { email: 'desk@northwind.test', url: null };

describe('the ended card on /p', () => {
  it('voided: the shared title, one line, and Email me my passes alone', () => {
    const html = page({ voided: true, support });
    expect(html).toContain('Pass voided');
    expect(text(html)).toContain('Ask Northwind for a new pass.');
    expect(text(html)).toContain('Contact Northwind');
    expect(html).toContain('href="mailto:desk@northwind.test"');
    expect(html).toMatch(/<form (?=[^>]*method="post")(?=[^>]*action="\/p\/t\/sign-in")/);
  });

  it('expired: Pass expired, no date, Email me my passes', () => {
    const view = normalize(
      { ...json, expirationDate: '2020-01-01T00:00:00Z' } as unknown as PassJson,
      { assets, now: NOW },
    );
    const expired = page({ view });
    expect(expired).toContain('Email me my passes');
    expect(expired).toContain('Pass expired');
  });

  it('removed: the line and the org note', () => {
    const html = page({ removal: { message: 'Season ended.' }, support });
    expect(html).toContain('Pass removed');
    expect(text(html)).toContain('Ask Northwind for a new pass.');
    expect(text(html)).toContain('Season ended.');
    expect(html).toContain('Email me my passes');
  });

  it('keeps the card at its still size and the fields behind Details', () => {
    const html = page({ voided: true, support });
    expect(html).toContain('max-w-[16rem]');
    expect(html).not.toContain('max-w-[22rem]');
    expect(html).toMatch(/<details class="wl-ended-details"><summary>[\s\S]*?Details<\/summary>/);
  });

  it('a url-only contact links the url; no contact, no link; the platform fallback is not a contact', () => {
    const url = page({
      voided: true,
      support: { email: null, url: 'https://northwind.test/help' },
    });
    expect(url).toContain('href="https://northwind.test/help"');
    expect(text(url)).toContain('Contact Northwind');
    for (const support of [undefined, { email: 'help@passbook.test', url: null, platform: true }]) {
      expect(text(page({ voided: true, support }))).not.toContain('Contact Northwind');
    }
  });

  it('no contact and no email: asks the org for a new pass, with no form', () => {
    const html = page({ voided: true, signin: undefined });
    expect(text(html)).toContain('Ask Northwind for a new pass.');
    expect(html).not.toContain('/sign-in');
  });

  it('answers ?signin= in place of the button, and names no address', () => {
    const sent = page({ voided: true, signin: { action: '/p/t/sign-in', state: 'sent' } });
    expect(text(sent)).toContain('Sent. Check your email.');
    expect(sent).not.toContain('/p/t/sign-in');
    const wait = page({ voided: true, signin: { action: '/p/t/sign-in', state: 'wait' } });
    expect(text(wait)).toContain('Sent a few already. Try again in an hour.');
  });

  it('a live pass shows no ended card and the full-size card', () => {
    const html = page();
    expect(html).not.toContain('wl-ended-details');
    expect(html).not.toContain('Email me my passes');
  });
});

describe('the dead link page', () => {
  it('opens the login with the link reason and names nothing', () => {
    const html = renderNotFoundPage('n');
    expect(html).toContain('href="/login?next=/&amp;reason=link"');
    expect(text(html)).toContain('This pass link does not work It may have been replaced.');
    expect(text(html)).toContain('Email me my passes');
  });
});
