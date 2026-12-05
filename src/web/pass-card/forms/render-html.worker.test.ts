import { describe, expect, it } from 'vitest';
import { renderPassEmail } from '../../../worker/email/pass.ts';
import { passSummary } from '../../../worker/email/pass-summary.ts';
import { renderPassPage } from '../../../worker/ssr/pass-page.tsx';
import { formsFixture } from './fixtures.ts';
import type { FormsData } from './types.ts';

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
    await expect(html).toMatchFileSnapshot('./rendered/email.txt');
  });

  it.each([
    ['page.txt', undefined],
    ['page-light.txt', 'light'],
    ['page-dark.txt', 'dark'],
  ] as const)('page %s', async (file, theme) => {
    const data = await formsFixture();
    await expect(page(data, theme)).toMatchFileSnapshot(`./rendered/${file}`);
  });
});
