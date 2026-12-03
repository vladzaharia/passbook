import { safeUrl } from '../../email/safe.ts';
import { EMAIL_LIGHT as c, emailShell, escapeHtml, titleHtml, type } from '../../email/shell.ts';

/** The security notice on the shared shell: blank lines split paragraphs, no buddy mood on bad news. */
export function securityNoticeEmail(base: string, subject: string, body: string) {
  const paragraphs = body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="margin:0 0 12px;${type('sm')};color:${c.text}" class="e-text">${escapeHtml(p).replace(/\r?\n/g, '<br>')}</p>`,
    )
    .join('\n');
  return {
    subject,
    text: `${subject}\n\n${body}`,
    html: emailShell({
      lang: 'en',
      title: subject,
      header: 'PassBook',
      ...(safeUrl(base) !== null ? { headerMark: `${base}/apple-touch-icon.png` } : {}),
      body: `${titleHtml(escapeHtml(subject), '0 0 16px')}\n${paragraphs}`,
    }),
  };
}
