import { ACCESS_COPY } from '../../shared/copy/access.ts';
import { EMAIL_LIGHT as c, emailShell, titleHtml, type } from './shell.ts';

/** To the person who asked, when an admin declines with "Email them". Fixed words, nothing of theirs is echoed. */
export function accessRequestDeclinedEmail() {
  const subject = ACCESS_COPY.declineSubject;
  const body = `${titleHtml(subject, '0 0 16px')}
<p style="margin:0;${type('sm')};color:${c.text}" class="e-text">${ACCESS_COPY.declineBody}</p>`;
  return {
    subject,
    text: ACCESS_COPY.declineBody,
    html: emailShell({ lang: 'en', title: subject, header: 'PassBook', body }),
  };
}
