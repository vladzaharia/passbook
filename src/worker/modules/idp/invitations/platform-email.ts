import {
  PLATFORM_INVITE_EMAIL as copy,
  type PlatformInviteItems,
} from '../../../../shared/copy/platform-invite.ts';
import { SURFACE_WORDS } from '../../../../shared/copy/surfaces.ts';
import { safeUrl } from '../../../email/safe.ts';
import {
  buttonHtml,
  EMAIL_LIGHT as c,
  emailShell,
  escapeHtml,
  titleHtml,
  type,
} from '../../../email/shell.ts';

export interface PlatformInvitationEmailInput {
  /** The invitation page; its fragment holds the secret. */
  link: string;
  /** PUBLIC_BASE_URL without the trailing slash. */
  base: string;
  inviter?: string | null;
  name?: string | null;
  items: PlatformInviteItems;
}

/** The platform invitation on the shared email shell. It holds no Polaris ID link: the page makes that on demand. */
export function platformInvitationEmail(input: PlatformInvitationEmailInput) {
  const greeting = copy.greeting(input.name);
  const line = copy.line(input.inviter);
  const items = copy.items(input.items);
  const list = items.map((item) => `<li style="margin:0 0 4px">${escapeHtml(item)}</li>`).join('');
  const body = `${titleHtml(escapeHtml(copy.title), '0 0 8px')}
${greeting ? `<p class="e-text" style="margin:0 0 8px;${type('sm')};color:${c.text}">${escapeHtml(greeting)}</p>` : ''}
<p class="e-text" style="margin:0 0 12px;${type('sm')};color:${c.text}">${escapeHtml(line)}</p>
<ul class="e-text" style="margin:0 0 24px;padding-left:20px;${type('sm')};color:${c.text}">${list}</ul>
${buttonHtml(input.link, copy.button, true)}
<p class="e-muted" style="margin:0;${type('xs')};color:${c.muted}">${copy.footer}</p>`;
  const images = safeUrl(input.base) !== null;
  return {
    subject: copy.subject,
    text: [
      copy.subject,
      ...(greeting ? [greeting] : []),
      line,
      items.map((item) => `- ${item}`).join('\n'),
      `${copy.button}: ${input.link}`,
      copy.footer,
    ].join('\n\n'),
    html: emailShell({
      lang: 'en',
      title: copy.subject,
      header: 'PassBook',
      surface: SURFACE_WORDS.console,
      ...(images
        ? {
            headerMark: `${input.base}/apple-touch-icon.png`,
            buddy: { base: input.base, mood: 'happy' },
          }
        : {}),
      body,
    }),
  };
}
