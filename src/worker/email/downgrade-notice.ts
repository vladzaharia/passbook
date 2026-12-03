import { DOWNGRADE_NOTICE_COPY as COPY } from '../../shared/copy/downgrade-notice.ts';
import { safeUrl } from './safe.ts';
import { EMAIL_LIGHT as c, emailShell, escapeHtml, titleHtml, type } from './shell.ts';

export interface DowngradeNoticeInput {
  base: string;
  org: string;
  planId: string;
  planLabel: string;
  /** The day it starts, formatted in the org's time zone. */
  date: string;
  included: number;
  ids: string[];
  idsMore?: number;
  brands: string[];
  brandsMore?: number;
  link: string;
}

/** To every org admin seven local days before a downgrade that leaves managed IDs or brands over the limit. */
export function downgradeNoticeEmail(input: DowngradeNoticeInput) {
  const {
    base,
    org,
    planId,
    planLabel,
    date,
    included,
    ids,
    idsMore = 0,
    brands,
    brandsMore = 0,
    link,
  } = input;
  const subject = COPY.subject(org, planLabel, date);
  const title = COPY.title(planLabel, date);
  const lists = [
    ...(ids.length ? [{ head: COPY.ids, rows: ids, more: idsMore }] : []),
    ...(brands.length ? [{ head: COPY.brands, rows: brands, more: brandsMore }] : []),
  ];
  const images = safeUrl(base) !== null;
  const html = `${titleHtml(escapeHtml(title), '0 0 16px')}
<p style="margin:0 0 16px;${type('sm')};color:${c.text}" class="e-text">${escapeHtml(COPY.intro(planLabel, included))}</p>
${lists
  .map(
    (l) =>
      `<p style="margin:0 0 4px;${type('sm')};color:${c.text}" class="e-text">${escapeHtml(l.head)}</p><ul style="margin:0 0 16px;padding-left:20px;${type('sm')};color:${c.text}" class="e-text">${[...l.rows, ...(l.more ? [COPY.more(l.more)] : [])].map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`,
  )
  .join('\n')}
<p style="margin:0 0 16px;${type('sm')};color:${c.text}" class="e-text">${escapeHtml(COPY.keep)}</p>
<p style="margin:0;${type('sm')}"><a href="${escapeHtml(link)}" style="color:${c.text};font-weight:600">${escapeHtml(COPY.action)}</a></p>`;
  const text = [
    title,
    COPY.intro(planLabel, included),
    ...lists.flatMap((l) => [
      l.head,
      ...l.rows.map((r) => `- ${r}`),
      ...(l.more ? [`- ${COPY.more(l.more)}`] : []),
    ]),
    COPY.keep,
    `${COPY.action}: ${link}`,
  ].join('\n\n');
  return {
    subject,
    text,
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
