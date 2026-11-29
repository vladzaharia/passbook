import { describe, expect, it } from 'vitest';
import { renderBundleEmail } from './bundle.ts';

const render = (over: Partial<Parameters<typeof renderBundleEmail>[0]> = {}) =>
  renderBundleEmail({
    orgName: 'Harbor <Lights>',
    bundleName: 'Family trip',
    pageUrl: 'https://w.test/b/t',
    addAllUrl: 'https://w.test/b/t/passes.pkpasses',
    badgeUrl: 'https://w.test/apple/badge/en/black@2x.png',
    passes: [
      { title: 'Mia', addUrl: 'https://w.test/b/t/p1/pass.pkpass' },
      { title: 'Old <pass>', addUrl: null },
    ],
    senderName: 'PassBook',
    ...over,
  });

describe('renderBundleEmail', () => {
  it('has the Add all badge, the page link and one row per pass', () => {
    const email = render();
    expect(email.subject).toBe('Your Harbor <Lights> passes');
    expect(email.html).toContain('href="https://w.test/b/t/passes.pkpasses"');
    expect(email.html).toContain('alt="Add to Apple Wallet"');
    expect(email.html).toContain('href="https://w.test/b/t"');
    expect(email.html).toContain('href="https://w.test/b/t/p1/pass.pkpass"');
    expect(email.text).toContain('Mia: https://w.test/b/t/p1/pass.pkpass');
    expect(email.text).toContain('Old <pass> (voided)');
    expect(email.fromName).toBe('Harbor <Lights> via PassBook');
  });

  it('escapes names and has no link for a voided pass', () => {
    const { html } = render();
    expect(html).not.toContain('Old <pass>');
    expect(html).toContain('Old &lt;pass&gt;');
    expect(html).toContain('Voided');
  });

  it('drops unsafe support contacts', () => {
    const { html } = render({ supportEmail: 'help@gym.test', supportUrl: 'javascript:alert(1)' });
    expect(html).toContain('mailto:help@gym.test');
    expect(html).not.toContain('javascript:');
  });

  it('marks every bordered cell for dark clients and styles the row actions as plain links', () => {
    const { html } = render();
    const cells = html.match(/<td[^>]*border-top:1px solid[^>]*>/g) ?? [];
    expect(cells).toHaveLength(4);
    for (const cell of cells) expect(cell).toContain('e-line');
    expect(html).toContain('.e-link{color:');
    const add = html.match(/<a class="e-link"[^>]*>Add<\/a>/)?.[0] ?? '';
    expect(add).toContain('text-decoration:underline');
    expect(add).not.toMatch(/border|padding/);
  });

  it('counts the passes beside the name and shares the support footer', () => {
    const { html, text } = render({ supportEmail: 'help@harbor.test' });
    expect(html).toContain('Family trip');
    expect(text).toContain('Family trip');
    expect(html).toContain('Questions: <a href="mailto:help@harbor.test"');
    expect(text).toContain('Questions: help@harbor.test');
  });

  it('carries the amber strip in test mode only', () => {
    const live = render();
    expect(live.html).not.toContain('e-test"');
    const test = render({ mode: 'test' });
    expect(test.html).toContain('class="e-test"');
    expect(test.html).toContain('Test bundle. It is not real and will be deleted.');
    expect(test.text).toContain('Test bundle. It is not real and will be deleted.');
  });

  it('tells same-titled passes apart and says passes, not pass', () => {
    const email = render({
      passes: [
        { title: 'Maya', addUrl: 'https://w.test/b/t/p1/pass.pkpass', detail: 'Tier: Plus' },
        { title: 'Maya', addUrl: 'https://w.test/b/t/p2/pass.pkpass', detail: 'Tier: Pro <b>' },
      ],
    });
    expect(email.html).toContain('Tier: Plus');
    expect(email.html).toContain('Tier: Pro &lt;b&gt;');
    expect(email.text).toContain('Maya (Tier: Plus): https://w.test/b/t/p1/pass.pkpass');
    expect(email.text).toContain('add the passes to your wallet');
  });

  it('adds a Google link under a pass only when one is passed, and drops an unsafe one', () => {
    const on = render({
      passes: [
        {
          title: 'Mia',
          addUrl: 'https://w.test/b/t/p1/pass.pkpass',
          wallets: [
            {
              label: 'Add to Google Wallet',
              url: 'https://w.test/b/t/p1/wallet/google',
              badge: { url: 'https://w.test/g.png', width: 170, height: 30 },
            },
            {
              label: 'Add to Samsung Wallet',
              url: 'javascript:alert(1)',
              badge: { url: 'https://w.test/s.png', width: 145, height: 30 },
            },
          ],
        },
        { title: 'Noor', addUrl: 'https://w.test/b/t/p2/pass.pkpass' },
      ],
    });
    expect(on.html).toContain('href="https://w.test/b/t/p1/wallet/google"');
    expect(on.html).toContain(
      'src="https://w.test/g.png" alt="Add to Google Wallet" width="170" height="30"',
    );
    expect(on.html).not.toContain('Samsung');
    expect(on.html).not.toContain('p2/wallet');
    expect(on.html).not.toMatch(/\.svg/);
    expect(on.text).toContain('  Add to Google Wallet: https://w.test/b/t/p1/wallet/google');
    expect(render().html).not.toContain('Google');
  });

  it('keeps one title, one button and a 96 px buddy; every row Add is a plain link', () => {
    const { html } = render({ buddyBase: 'https://w.test' });
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    const visible = html.replace(/<!--\[if mso\]>[\s\S]*?<!\[endif\]-->/g, '');
    const anchors = visible.match(/<a [^>]*>/g) ?? [];
    expect(anchors.filter((a) => /class="e-(btn|block)"/.test(a))).toHaveLength(1);
    expect(anchors.filter((a) => /border:1px solid/.test(a))).toHaveLength(0);
    const imgs = html.match(/<img [^>]*\/email\/buddy-[^>]*>/g) ?? [];
    expect(imgs).toHaveLength(2);
    for (const img of imgs) expect(img).toContain('width="96"');
  });

  it('keeps one line under the title', () => {
    const { html } = render();
    const lines = html.match(/<p class="e-muted"[^>]*font-size:14px[^>]*>/g) ?? [];
    expect(lines).toHaveLength(1);
  });
});
