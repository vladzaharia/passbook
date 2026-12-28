import { describe, expect, it } from 'vitest';
import { accessRequestEmail } from './access-request.ts';
import { renderBundleEmail } from './bundle.ts';
import { identityLinkedEmail } from './identity-linked.ts';
import { kioskHostEmail } from './kiosk-host.ts';
import { notice, orgClosedEmail, orgReopenedEmail } from './org-closed.ts';
import { orgScimTokenEmail } from './org-scim-token.ts';
import { renderPassEmail } from './pass.ts';
import { pinDigestEmail, pinOrgCapEmail } from './pin-digest.ts';
import { pinOnlyOffEmail } from './pin-only-off.ts';
import { platformAdminGrantedEmail } from './platform-admin-granted.ts';
import { platformAdminRevokedEmail } from './platform-admin-revoked.ts';
import { renderReplyToConfirm } from './reply-to-confirm.ts';
import { renderSignInEmail } from './sign-in.ts';
import { templateReviewEmail } from './template-review.ts';

const BASE = 'https://w.test';
const ORG = 'Northside Climbing';

const pass = (over = {}) =>
  renderPassEmail({
    orgName: ORG,
    downloadUrl: `${BASE}/p/t/pass.pkpass`,
    printUrl: `${BASE}/p/t/print`,
    manageUrl: `${BASE}/p/t`,
    badgeUrl: `${BASE}/apple/badge/en/black@2x.png`,
    attached: true,
    buddyBase: BASE,
    ...over,
  });
const signIn = (over = {}) =>
  renderSignInEmail({
    purpose: 'sign_in',
    link: `${BASE}/auth/magic?t=abc`,
    base: BASE,
    code: '123456',
    expiresMinutes: 15,
    ...over,
  });

/** Every listed email, with the buddy on where the email has one. */
const EMAILS: Record<string, { html: string; buddy: boolean }> = {
  'sign-in': { html: signIn().html, buddy: true },
  'sign-in code first': { html: signIn({ prefer: 'code' }).html, buddy: true },
  'confirm email': {
    html: signIn({ purpose: 'verify_email', code: undefined, requester: 'ada@example.test' }).html,
    buddy: true,
  },
  pass: { html: pass().html, buddy: true },
  'pass with every wallet': {
    html: pass({
      publicBaseUrl: BASE,
      walletOffers: (['google', 'samsung'] as const).map((provider) => ({
        provider,
        href: `/p/t/wallet/${provider}`,
        installation: 'unknown' as const,
      })),
    }).html,
    buddy: true,
  },
  'pass without art': { html: pass({ buddyBase: null }).html, buddy: false },
  bundle: {
    html: renderBundleEmail({
      orgName: ORG,
      bundleName: 'Family trip',
      pageUrl: `${BASE}/b/t`,
      addAllUrl: `${BASE}/b/t/passes.pkpasses`,
      badgeUrl: `${BASE}/apple/badge/en/black@2x.png`,
      buddyBase: BASE,
      passes: [
        { title: 'Mia', addUrl: `${BASE}/b/t/p1/pass.pkpass` },
        { title: 'Sam', addUrl: `${BASE}/b/t/p2/pass.pkpass` },
      ],
    }).html,
    buddy: true,
  },
  'org closed': { html: orgClosedEmail(BASE, ORG, 'Jan 3').html, buddy: true },
  'org reopened': { html: orgReopenedEmail(BASE, ORG).html, buddy: true },
  'identity linked': { html: identityLinkedEmail(BASE).html, buddy: true },
  'kiosk host': {
    html: kioskHostEmail(BASE, ORG, {
      guest: 'Sam L.',
      place: 'Front desk',
      at: 0,
      zone: 'UTC',
      clock24: false,
    }).html,
    buddy: true,
  },
  'pin digest': { html: pinDigestEmail(BASE, ORG, ['PIN shared.']).html, buddy: true },
  'pin cap': { html: pinOrgCapEmail(BASE, ORG).html, buddy: true },
  'pin only off': { html: pinOnlyOffEmail(BASE, ORG).html, buddy: true },
  'org scim token': { html: orgScimTokenEmail(BASE, ORG, 'made').html, buddy: true },
  'platform admin granted': {
    html: platformAdminGrantedEmail(BASE, 'ada@example.test', 'bo@example.test').html,
    buddy: true,
  },
  'platform admin revoked': {
    html: platformAdminRevokedEmail(BASE, 'ada@example.test', 'bo@example.test').html,
    buddy: true,
  },
  'reply-to': {
    html: renderReplyToConfirm({ orgName: ORG, address: 'hi@gym.test', link: `${BASE}/c/t` }).html,
    buddy: false,
  },
  'template review': {
    html: templateReviewEmail({
      base: BASE,
      link: `${BASE}/t`,
      template: 'Day pass',
      version: '2',
      by: 'Ada',
    }).html,
    buddy: true,
  },
  'access request': {
    html: accessRequestEmail({
      name: 'Ada',
      email: 'ada@example.test',
      org: ORG,
      role: null,
      orgUrl: null,
      size: 'unsure',
      plan: 'unsure',
      timeZone: 'America/Los_Angeles',
      purpose: 'Memberships',
      message: '',
    }).html,
    buddy: false,
  },
};

/** The mark in the band: the org's name where the mail is about an org, else PassBook's own. */
const PASSBOOK_MARK = new Set([
  'sign-in',
  'sign-in code first',
  'confirm email',
  'identity linked',
  'template review',
  'access request',
  'platform admin granted',
  'platform admin revoked',
]);
const markOf = (name: string) => (PASSBOOK_MARK.has(name) ? 'PassBook' : ORG);

/** The band's text: everything between the body tag and the title. */
const bandText = (html: string) =>
  html
    .slice(html.indexOf('<body'), html.indexOf('<h1'))
    .replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, '')
    .replace(/<[^>]+>|&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** A body line: a text paragraph at the sm step, beyond the test strip and the "Or ..." labels. */
const lines = (html: string) =>
  (visible(html).match(/<p [^>]*>[^<]*<\/p>/g) ?? []).filter(
    (p) => p.includes('font-size:14px') && !/class="[^"]*e-(test|or)\b/.test(p),
  );

/** Word-only fallbacks sit in `[if mso]` comments and repeat the button. */
const visible = (html: string) => html.replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, '');

/** A button is an e-btn/e-block anchor or any anchor drawn with a border and padding. */
const isButton = (tag: string) =>
  /class="e-(btn|block)"/.test(tag) ||
  (/border:1px solid/.test(tag) && /padding:\d+px \d+px/.test(tag));

describe('email anatomy', () => {
  describe.each(Object.entries(EMAILS))('%s', (name, { html, buddy }) => {
    it('has one title', () => {
      expect(visible(html).match(/<h1[\s>]/g)).toHaveLength(1);
    });

    it('has at most one button', () => {
      const buttons =
        visible(html)
          .match(/<a [^>]*>/g)
          ?.filter(isButton) ?? [];
      expect(buttons.length).toBeLessThanOrEqual(1);
    });

    it('names its sender in the band', () => {
      // A staff email adds its surface word after the name.
      expect(bandText(html).replace(/ (CONSOLE|DEVELOPERS)$/, '')).toBe(markOf(name));
    });

    it('has one line under the title, and one fine-print line', () => {
      expect(lines(html).length).toBeLessThanOrEqual(1);
      const fine = (
        visible(html).match(
          /<p class="e-muted"[^>]*font-size:12px[^>]*>[^<]*(?:<[^p][^>]*>[^<]*)*<\/p>/g,
        ) ?? []
      ).filter((p) => !p.includes('Questions:'));
      expect(fine.length).toBeLessThanOrEqual(1);
    });

    it('draws the buddy at 96 px, or not at all', () => {
      const imgs = [...html.matchAll(/<img [^>]*src="[^"]*\/email\/buddy-[^>]*>/g)].map(
        (m) => m[0],
      );
      if (!buddy) return expect(imgs).toEqual([]);
      expect(imgs).toHaveLength(2);
      for (const img of imgs) {
        expect(img).toContain('width="96"');
        expect(img).toContain('style="display:block;width:96px;');
      }
    });

    it('answers dark clients through the shared block', () => {
      expect(html).toContain('@media (prefers-color-scheme:dark)');
      expect(html).toContain('.e-page{background:');
    });
  });

  it('keeps a notice’s button off the line above it', () => {
    const body = (action?: { href: string; label: string }) =>
      /<p style="margin:([^;]*);[^>]*>Body\.<\/p>/.exec(
        notice(BASE, 'Subject', 'Body.', ORG, undefined, action).html,
      )?.[1];
    expect(body({ href: `${BASE}/t`, label: 'Open' })).toBe('0 0 24px');
    expect(body()).toBe('0');
    // A link the email refuses to draw leaves no gap either.
    expect(body({ href: 'ftp://w.test', label: 'Open' })).toBe('0');
  });

  it('a staff email wears the Rule: a solid bar cell and the surface word, no gradient or clip', () => {
    const html = templateReviewEmail({
      base: BASE,
      link: `${BASE}/t`,
      template: 'Day pass',
      version: '2',
      by: 'Ada',
    }).html;
    expect(html).toMatch(/class="e-bar e-sf"[^>]*bgcolor="#7a2fff"/i);
    expect(html.toLowerCase()).toContain('.e-bar{background-color:#9a5cff!important}');
    expect(html).toMatch(/text-transform:uppercase[^>]*>CONSOLE<\/td>/);
    expect(html).toContain('@media (max-width:420px){.e-sf{display:none!important}}');
    const bar = /<td class="e-bar e-sf"[^>]*>/.exec(html)?.[0] ?? '';
    expect(bar).not.toMatch(/gradient|clip/);
    // The sign-in email is holder-facing: the name alone.
    expect(signIn().html).not.toContain('e-bar');
  });
});
