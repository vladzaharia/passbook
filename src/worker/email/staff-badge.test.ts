import { describe, expect, it } from 'vitest';
import { LEGAL_LINKS } from '../../shared/copy/legal-links.ts';
import {
  BADGE_NOTICE_KINDS,
  badgeAdminEmail,
  badgeHolderEmail,
  badgeSetupUrl,
} from './staff-badge.ts';

const BASE = 'https://passbook.example';
const holder = {
  base: BASE,
  pass: 'Staff pass',
  org: 'Acme',
  staff: 'Sam Door',
  badgeId: 'badge-1',
};
const admin = {
  base: BASE,
  staff: 'Sam Door',
  org: 'Acme',
  orgId: 'org-1',
  staffId: 'staff-1',
  pass: 'Staff pass',
};
const SETUP = `${BASE}/account/badges/setup?badge=badge-1`;
const REVIEW = `${BASE}/admin/o/org-1/scanning?tab=staff&staffId=staff-1`;

// The shell's Terms and Privacy footer is the same in every mail; the checks are about the body's links.
const LEGAL = new Set<string>(LEGAL_LINKS.map((l) => l.url));
const urlsOf = (s: string) =>
  [...s.matchAll(/https?:\/\/[^\s"'<>)]+/g)]
    .map((m) => (m[0] ?? '').replaceAll('&amp;', '&'))
    .filter((u) => !LEGAL.has(u));

describe('staff badge mail', () => {
  for (const kind of BADGE_NOTICE_KINDS) {
    it(`renders the ${kind} admin mail`, () => {
      expect(badgeAdminEmail(kind, admin)).toMatchSnapshot();
    });
    const mail = badgeHolderEmail(kind, holder);
    if (mail) {
      it(`renders the ${kind} holder mail`, () => {
        expect(mail).toMatchSnapshot();
      });
    }
  }

  it('gives pin_not_me and ready no holder copy', () => {
    expect(badgeHolderEmail('pin_not_me', holder)).toBeNull();
    expect(badgeHolderEmail('ready', holder)).toBeNull();
  });

  it('builds the setup link from the badge id alone', () => {
    expect(badgeSetupUrl(BASE, 'badge-1')).toBe(SETUP);
  });

  it('links invite and pin_reset to the setup route only, with no fragment or code', () => {
    for (const kind of ['invite', 'pin_reset'] as const) {
      const mail = badgeHolderEmail(kind, holder);
      expect(mail).not.toBeNull();
      for (const body of [mail?.html ?? '', mail?.text ?? '']) {
        const urls = urlsOf(body);
        expect(urls).toContain(SETUP);
        for (const u of urls) {
          expect(u.startsWith(BASE)).toBe(true);
          expect(u).not.toContain('#');
        }
        expect(urls.filter((u) => u.includes('/account/'))).toEqual(
          urls.filter((u) => u === SETUP),
        );
      }
    }
  });

  it('has no Set up button without a badge id', () => {
    expect(badgeHolderEmail('invite', { ...holder, badgeId: undefined })?.html).not.toContain(
      '/account/badges/setup',
    );
  });

  it('links the admin notices to the admin badge panel only', () => {
    for (const kind of ['pin_not_me', 'ready'] as const) {
      const mail = badgeAdminEmail(kind, admin);
      for (const body of [mail.html, mail.text]) {
        const urls = urlsOf(body);
        expect(urls).toContain(REVIEW);
        for (const u of urls) expect(u.startsWith(BASE)).toBe(true);
        expect(urls.filter((u) => u.includes('/admin/'))).toEqual(urls.filter((u) => u === REVIEW));
      }
    }
  });

  it('names who reported and which badge in pin_not_me', () => {
    const mail = badgeAdminEmail('pin_not_me', admin);
    expect(mail.text).toContain('Sam Door');
    expect(mail.text).toContain('Staff pass');
  });
});
