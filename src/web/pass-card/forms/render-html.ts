import type { FormsData } from './types.ts';

const BASE = 'https://forms.example';

/** The real delivery email for this pass, from the worker's own renderer. Loaded on demand: it is not in the main bundle. */
export async function emailHtml(data: FormsData): Promise<string> {
  const [{ renderPassEmail }, { passSummary }] = await Promise.all([
    import('../../../worker/email/pass.ts'),
    import('../../../worker/email/pass-summary.ts'),
  ]);
  return renderPassEmail({
    orgName: data.org.name,
    downloadUrl: null,
    manageUrl: `${BASE}/p/preview`,
    badgeUrl: `${BASE}/badge.png`,
    attached: false,
    passTitle: data.template,
    summary: passSummary(data.passJson, { now: data.now, timeZone: data.timeZone }),
    mode: 'test',
  }).html;
}

/** The real holder pass page for this pass, from the SSR renderer. Scripts do not run in the frame. */
export async function pageHtml(
  data: FormsData,
  theme: 'light' | 'dark' | undefined,
): Promise<string> {
  const { renderPassPage } = await import('../../../worker/ssr/pass-page.tsx');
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
