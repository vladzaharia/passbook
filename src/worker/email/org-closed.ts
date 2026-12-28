import { ORG_LIFECYCLE_COPY as COPY } from '../../shared/copy/org-lifecycle.ts';
import { safeUrl } from './safe.ts';
import { buttonHtml, EMAIL_LIGHT as c, emailShell, escapeHtml, titleHtml, type } from './shell.ts';

interface Rendered {
  subject: string;
  html: string;
  text: string;
}

/** `org`: the band names the org the mail is about, else it is PassBook's own. */
export function notice(
  base: string,
  subject: string,
  body: string,
  org?: string,
  title = subject,
  action?: { href: string; label: string },
  footer?: string,
): Rendered {
  const link = action && safeUrl(action.href) !== null ? action : undefined;
  const html = `${titleHtml(escapeHtml(title), '0 0 16px')}
<p style="margin:0${link ? ' 0 24px' : ''};${type('sm')};color:${c.text}" class="e-text">${escapeHtml(body)}</p>${link ? `\n${buttonHtml(link.href, link.label, true)}` : ''}${footer ? `\n<p class="e-muted" style="margin:16px 0 0;${type('xs')};color:${c.muted}">${escapeHtml(footer)}</p>` : ''}`;
  const images = safeUrl(base) !== null;
  return {
    subject,
    text: `${title}\n\n${body}${link ? `\n\n${link.label}: ${link.href}` : ''}${footer ? `\n\n${footer}` : ''}`,
    html: emailShell({
      lang: 'en',
      title: subject,
      header: org ?? 'PassBook',
      ...(images
        ? {
            ...(org ? {} : { headerMark: `${base}/apple-touch-icon.png` }),
            buddy: { base, mood: 'curious' },
          }
        : {}),
      body: html,
    }),
  };
}

/** To every org admin when the org closes. `purgeDate` is the day after which the data is removed. */
export const orgClosedEmail = (base: string, org: string, purgeDate: string): Rendered =>
  notice(base, COPY.closedSubject(org), COPY.closedBody(purgeDate), org, 'Closed');

export const orgReopenedEmail = (base: string, org: string): Rendered =>
  notice(base, COPY.reopenedSubject(org), COPY.reopenedBody(), org, 'Open again');
