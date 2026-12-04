import { OVERAGE_COPY as COPY } from '../../shared/copy/billing-overage.ts';
import { safeUrl } from './safe.ts';
import { EMAIL_LIGHT as c, emailShell, escapeHtml, titleHtml, type } from './shell.ts';

export interface BillingAlertInput {
  base: string;
  org: string;
  /** A plan preset id; its generated icon marks the mail. */
  planId: string;
  percent: number;
  extrasMinor: number;
  capMinor: number;
  /** The plan page of the org. */
  link: string;
}

/** To every org admin when the month's extras cross 50, 80 and 100% of the overage cap. */
export function billingAlertEmail(input: BillingAlertInput) {
  const { base, org, planId, percent, extrasMinor, capMinor, link } = input;
  const subject = COPY.alertSubject(org, percent);
  const title = COPY.alertTitle(percent);
  const body = COPY.alertBody(extrasMinor, capMinor, percent);
  const images = safeUrl(base) !== null;
  const html = `${titleHtml(escapeHtml(title), '0 0 16px')}
<p style="margin:0 0 16px;${type('sm')};color:${c.text}" class="e-text">${escapeHtml(body)}</p>
<p style="margin:0;${type('sm')}"><a href="${escapeHtml(link)}" style="color:${c.text};font-weight:600">${escapeHtml(COPY.alertAction)}</a></p>`;
  return {
    subject,
    text: `${title}\n\n${body}\n\n${COPY.alertAction}: ${link}`,
    html: emailShell({
      lang: 'en',
      title: subject,
      header: org,
      ...(images
        ? { headerMark: `${base}/email/plans/${planId}-2x.png`, buddy: { base, mood: 'curious' } }
        : {}),
      body: html,
    }),
  };
}
