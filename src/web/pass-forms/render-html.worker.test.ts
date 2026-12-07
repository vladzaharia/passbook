import { describe, expect, it } from 'vitest';
import { renderPassEmail } from '../../worker/email/pass.ts';
import { passSummary } from '../../worker/email/pass-summary.ts';
import { renderPassPage } from '../../worker/ssr/pass-page.tsx';
import { formsFixture } from './fixtures.ts';
import type { FormsData } from './types.ts';

/** The frame's page would move its code with entrance motion after the markers measured it. */
const STILL =
  '<style>*,::before,::after{animation:none!important;transition:none!important}</style>';
const still = (html: string) =>
  html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace('</head>', `${STILL}</head>`);
const OUT = '../../../public/forms-preview';
const BASE = 'https://forms.example';

function page(data: FormsData, theme: 'light' | 'dark' | undefined): string {
  return renderPassPage({
    view: data.view,
    passJson: data.passJson,
    now: data.now,
    timeZone: data.timeZone,
    nonce: 'forms',
    theme,
    orgName: data.org.name,
    orgLabel: data.org.name,
    passTitle: data.template,
    downloadHref: null,
    walletOffers: [],
    publicUrl: `${BASE}/p/preview`,
    voided: false,
    mode: 'test',
    device: { device: 'iphone', inApp: false },
  });
}

describe('the forms show the real renderers', () => {
  it('email', async () => {
    const data = await formsFixture();
    const { html } = renderPassEmail({
      orgName: data.org.name,
      downloadUrl: null,
      manageUrl: `${BASE}/p/preview`,
      badgeUrl: `${BASE}/badge.png`,
      attached: false,
      passTitle: data.template,
      summary: passSummary(data.passJson, { now: data.now, timeZone: data.timeZone }),
      mode: 'test',
    });
    await expect(still(html)).toMatchFileSnapshot(`${OUT}/email.html`);
  });

  it.each([
    ['page.html', undefined],
    ['page-light.html', 'light'],
    ['page-dark.html', 'dark'],
  ] as const)('page %s', async (file, theme) => {
    const data = await formsFixture();
    await expect(still(page(data, theme))).toMatchFileSnapshot(`${OUT}/${file}`);
  });

  it('the written files carry the still block and no script', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['email', 'page', 'page-light', 'page-dark']) {
      const html = readFileSync(new URL(`${OUT}/${f}.html`, import.meta.url), 'utf8');
      expect(html, f).toContain(STILL);
      expect(html, f).not.toMatch(/<script\b/i);
    }
  });
});
