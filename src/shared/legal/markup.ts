import { ICONS } from './icons.ts';
import type { LegalBlock, LegalSection } from './types.ts';

export const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export const ico = (name: string, cls = '') =>
  `<svg class="ic${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] ?? ICONS.doc}</svg>`;

type Link = [phrase: string, href: string];

/** The text's own light markup (code, bold, emphasis, links, bare emails) as HTML. */
export function inline(s: string, links: Link[] = []): string {
  let t = esc(s);
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  t = t.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  t = t.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  for (const [phrase, href] of links)
    t = t.replace(
      new RegExp(`(?<![\\w>"])${phrase}(?![\\w<])`, 'g'),
      `<a href="${href}">${phrase}</a>`,
    );
  return t.replace(/([\w.+-]+@[\w-]+\.[\w.]+\w)/g, '<a href="mailto:$1">$1</a>');
}

const COLUMNS = [
  ['orgs', 'Organizations'],
  ['staff', 'Staff'],
  ['holders', 'Pass holders'],
] as const;

/** The what-we-collect table: who each category is about, as dots under the three audiences. */
function matrix(rows: string[][]): string {
  const head = `<tr><th>Category</th><th>Examples</th>${COLUMNS.map(([, n]) => `<th class="c">${n}</th>`).join('')}</tr>`;
  const body = rows
    .map((r) => {
      const a = (r[2] ?? '').toLowerCase();
      const every = /everyone/.test(a);
      const has = (k: string) =>
        every ||
        (k === 'orgs' && /organi[sz]ation|admin/.test(a)) ||
        (k === 'staff' && /staff/.test(a)) ||
        (k === 'holders' && /holder/.test(a));
      const cells = COLUMNS.map(([k, n]) =>
        has(k)
          ? `<td class="c"><span class="dot k-${k}" role="img" aria-label="${n}: yes"></span></td>`
          : '<td class="c"><span class="dash" aria-hidden="true"></span></td>',
      ).join('');
      return `<tr><th scope="row">${inline(r[0] ?? '')}</th><td>${inline(r[1] ?? '')}</td>${cells}</tr>`;
    })
    .join('');
  return `<div class="tw matrix"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

function table(head: string[], rows: string[][], links: Link[]): string {
  if (head[0] === 'Category' && head[2] === 'About') return matrix(rows);
  const kind =
    head[0] === 'Cookie'
      ? 'cookies'
      : head[0] === 'Provider'
        ? 'providers'
        : head[0] === 'What'
          ? 'keep'
          : '';
  const th = head.map((c) => `<th>${inline(c, links)}</th>`).join('');
  const tr = rows
    .map((r) => {
      const cells = r
        .map((c, i) => {
          if (i === 0) {
            if (kind === 'cookies') return `<th scope="row"><code>${esc(c)}</code></th>`;
            if (kind === 'providers')
              return `<th scope="row"><span class="pv"><span class="prov" data-c="${esc(c[0] ?? '')}">${esc(c[0] ?? '')}</span>${esc(c)}</span></th>`;
            return `<th scope="row">${inline(c, links)}</th>`;
          }
          if (kind === 'keep' && i === 1)
            return `<td><span class="keep">${inline(c, links)}</span></td>`;
          return `<td>${inline(c, links)}</td>`;
        })
        .join('');
      return `<tr>${cells}</tr>`;
    })
    .join('');
  return `<div class="tw ${kind}"><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
}

const WHO = `<figure class="who" aria-label="Who is responsible for what">
  <div class="who-org">
    <h3>${ico('org')}The organization</h3>
    <p class="who-role">Controls</p>
    <ul><li>${ico('pass')}Pass holders</li><li>${ico('badge')}Staff door records</li><li>${ico('scan')}Scans and visits</li></ul>
  </div>
  <div class="who-link" aria-hidden="true"><span>Processes on its behalf</span><svg viewBox="0 0 120 24"><path d="M120 12H8M16 5l-8 7 8 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
  <div class="who-us">
    <h3>${ico('buddy')}Polaris Key</h3>
    <p class="who-role">Controls</p>
    <ul><li>${ico('key')}Admin and developer accounts</li><li>${ico('lock')}Staff device sign-ins</li><li>${ico('coin')}Billing</li><li>${ico('globe')}Website visitors</li></ul>
  </div>
</figure>`;

function block(b: LegalBlock, links: Link[]): string {
  switch (b.t) {
    case 'p':
      return `<p>${inline(b.text, links)}</p>`;
    case 'ul':
    case 'ol':
      return `<${b.t}>${b.items.map((i) => `<li>${inline(i, links)}</li>`).join('')}</${b.t}>`;
    case 'table':
      return table(b.head, b.rows, links);
    case 'who':
      return WHO;
  }
}

const href = (label: string, v: string) =>
  label === 'Email'
    ? `mailto:${v}`
    : label === 'Phone'
      ? `tel:${v.replace(/[^+\d]/g, '')}`
      : `https://maps.apple.com/?q=${encodeURIComponent(v.replace(/; /g, ', '))}`;

/** A section's body: its blocks, or the contact card. */
export function sectionBody(s: LegalSection, links: Link[]): string {
  if (s.contact)
    return `<ul class="contact">${s.contact
      .map(
        (c) =>
          `<li><span class="tile">${ico(c.icon)}</span><span class="mono">${esc(c.label)}</span><a href="${href(c.label, c.value)}">${c.value.split('; ').map(esc).join('<br>')}</a></li>`,
      )
      .join('')}</ul>`;
  return (s.body ?? []).map((b) => block(b, links)).join('\n');
}
