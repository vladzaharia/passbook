import { esc, ico, inline, sectionBody } from './markup.ts';
import type { Audience, LegalDoc, LegalManifest, LegalVersion } from './types.ts';

export type AudienceFilter = Exclude<Audience, 'everyone'>;

const AUDIENCES: [AudienceFilter, string, string][] = [
  ['orgs', 'Organizations', 'org'],
  ['staff', 'Staff', 'badge'],
  ['holders', 'Pass holders', 'pass'],
];
const TONES = ['teal', 'violet', 'gold', 'rose', 'blue'];
const OTHER: Record<LegalDoc, { path: string; name: string }> = {
  terms: { path: '/privacy', name: 'Privacy Policy' },
  privacy: { path: '/terms', name: 'Terms of Service' },
};

/** `?for=` as the page reads it: a known audience, or null for everything. */
export function parseAudience(value: string | null | undefined): AudienceFilter | null {
  return AUDIENCES.find(([k]) => k === value)?.[0] ?? null;
}

/** The permanent address of a version; the current one is the bare path. */
export const versionPath = (m: LegalManifest, date: string) =>
  date === m.current ? `/${m.doc}` : `/${m.doc}/${date}`;

const BUDDY =
  '<svg viewBox="0 0 20 20" aria-hidden="true"><svg y="-3" width="20" height="10" viewBox="0 -3 20 10" overflow="hidden" aria-hidden="true"><rect class="p1" transform="rotate(-18 6 10)" fill="#2dd4bf" x="3" y="1" width="6" height="9" rx="1.25"/><rect class="p2" transform="rotate(18 14 10)" fill="#ffc24d" x="11" y="1" width="6" height="9" rx="1.25"/><rect fill="#9a5cff" x="7" width="6" height="9" rx="1.25"/></svg><rect x="1" y="7" width="18" height="12" rx="3.5" fill="none" stroke="currentColor" stroke-width="2"/><circle class="eye" cx="7" cy="12.5" r="1.5" fill="currentColor"/><circle class="eye" cx="13" cy="12.5" r="1.5" fill="currentColor"/><path d="M8 15.25q2 1.5 4 0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

const num = (i: number) => String(i + 1).padStart(2, '0');

/**
 * The page's <main> for one version. A filter keeps the sections for that audience and for everyone,
 * numbered as in the full text, with a contents list to match.
 */
export function renderLegalMain(
  m: LegalManifest,
  v: LegalVersion,
  filter: AudienceFilter | null,
): string {
  const doc = v.content;
  const isCurrent = v.date === m.current;
  const base = versionPath(m, v.date);
  const other = OTHER[m.doc];
  const links: [string, string][] = [[other.name, other.path]];
  const visible = (aud: readonly Audience[]) =>
    !filter || aud.includes('everyone') || aud.includes(filter);
  const cards = doc.short
    .map((c, i) => {
      const n = doc.short.length;
      const wide = `${n % 4 === 3 && i === n - 1 ? ' w4' : ''}${n % 2 && i === n - 1 ? ' w2' : ''}`;
      return `<li class="card t-${TONES[i % 5]}${wide}" style="--d:${i * 55}ms"><span class="tile">${ico(c.icon)}</span><h3>${inline(c.title)}</h3><p>${inline(c.text)}</p></li>`;
    })
    .join('');
  const toc = doc.sections
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => visible(s.audiences))
    .map(
      ({ s, i }) =>
        `<li data-aud="${s.audiences.join(' ')}"><a href="#${s.id}"><span class="tn">${num(i)}</span><span>${esc(s.title)}</span></a></li>`,
    )
    .join('');
  const secs = doc.sections
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => visible(s.audiences))
    .map(({ s, i }) => {
      const tags = s.audiences
        .filter((a) => a !== 'everyone')
        .map((a) => `<span class="atag">${AUDIENCES.find(([k]) => k === a)?.[1] ?? a}</span>`)
        .join('');
      return `<section class="sec t-${TONES[i % 5]}" id="${s.id}" data-aud="${s.audiences.join(' ')}" aria-labelledby="${s.id}-h">
  <header class="sec-h"><span class="tile">${ico(s.icon)}</span><div><div class="sec-meta"><span class="lg-num">${num(i)}</span>${tags}</div><h2 id="${s.id}-h">${esc(s.title)}</h2></div></header>
  ${s.inShort ? `<p class="short">${inline(s.inShort)}</p>` : ''}
  <div class="prose">${sectionBody(s, links)}</div>
</section>`;
    })
    .join('\n');
  const ordinal = (date: string) =>
    m.versions.length - m.versions.findIndex((x) => x.date === date);
  const history = m.versions
    .map((h) => {
      const here = h.date === v.date;
      const label = here
        ? isCurrent
          ? 'Current'
          : 'Viewing'
        : h.date === m.current
          ? 'Current'
          : 'View';
      return `<li${here ? ' class="now"' : ''}><time datetime="${h.date}">${esc(h.effective)}</time><span>${esc(h.note)}</span>${here ? `<b class="cur">${label}</b>` : `<a href="${versionPath(m, h.date)}">${label}</a>`}</li>`;
    })
    .join('');
  const picker = m.versions
    .map(
      (h) =>
        `<li><a href="${versionPath(m, h.date)}"${h.date === v.date ? ' aria-current="true"' : ''}>${esc(h.effective)}${h.date === m.current ? '<b>Current</b>' : ''}</a></li>`,
    )
    .join('');
  const chips = [
    `<a class="achip" href="${base}"${filter ? '' : ' aria-current="true"'} data-for="">${ico('list')}<span>All</span></a>`,
    ...AUDIENCES.map(
      ([k, name, icon]) =>
        `<a class="achip k-${k}" href="${base}?for=${k}" data-for="${k}"${filter === k ? ' aria-current="true"' : ''}>${ico(icon)}<span>${name}</span></a>`,
    ),
  ].join('');
  const [first = '', ...rest] = doc.title.split(' ');
  return `${isCurrent ? '' : `<div class="oldbar" role="note"><div class="wrap oldbar-in">${ico('clock')}<p>This is an earlier version, effective ${esc(v.effective)}. <a href="/${m.doc}">Read the current version.</a></p></div></div>`}
<section class="lg-hero wrap" aria-labelledby="h1">
  <div class="hero-copy">
    <h1 class="lg-h1" id="h1"><span>${esc(first)}</span> <span class="lg-gold">${esc(rest.join(' '))}</span></h1>
    <p class="lg-lede">${esc(doc.lede)}</p>
  </div>
  <div class="lg-ticket">
    <div class="buddy-peek" aria-hidden="true">${BUDDY}</div>
    <div class="lg-ticket-main"><span class="mono">Effective · Version ${ordinal(v.date)}</span><strong>${esc(v.effective)}</strong></div>
    <div class="lg-ticket-stub">
      <details class="picker"><summary>${ico('clock')}Versions${ico('down', 'chev')}</summary><ul>${picker}</ul></details>
      <svg class="lg-barcode" viewBox="0 0 150 24" aria-hidden="true"><path d="M0 12h150" stroke="currentColor" stroke-width="24" stroke-dasharray="3 2 1 2 5 1 2 3 1 1 4 2 2 1 3 3"/></svg>
    </div>
  </div>
</section>

<div class="chipbar"><nav class="wrap chipbar-in"${filter ? ' data-filtered' : ''} aria-label="Show sections for"><span class="mono lab">For</span>${chips}</nav></div>

<div class="wrap">
  <section class="shorts" aria-labelledby="sv"><h2 class="h-sec" id="sv">The short version</h2>
    <ul class="cards">${cards}</ul>
    ${doc.shortNote ? `<p class="note">${esc(doc.shortNote)}</p>` : ''}
  </section>
</div>

<div class="wrap layout">
  <aside class="toc-wrap"><details class="toc" open><summary><span class="mono">Contents</span>${ico('down', 'chev')}</summary><ol>${toc}</ol></details></aside>
  <div class="content">
${secs}
  </div>
</div>

<div class="wrap"><section class="history" aria-labelledby="hh"><h2 class="h-sec" id="hh">Version history</h2><ol>${history}</ol>
  <p class="other"><a class="btn btn-outline" href="${other.path}">${other.name}${ico('arrow')}</a></p></section></div>
`;
}
