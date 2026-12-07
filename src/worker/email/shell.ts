import { EMAIL_TOKENS as T } from '../../generated/resolved-tokens.ts';
import { LEGAL_LINKS } from '../../shared/copy/legal-links.ts';
import { creditWords, passbookCredit } from '../../shared/copy/passbook-credit.ts';
import {
  EMAIL_BADGE,
  EMAIL_BUDDY,
  EMAIL_MARK,
  type EmailMood,
  markPath,
} from '../../shared/email-art.ts';
import { escapeHtml } from '../../shared/html.ts';
import { buddySliceHtml } from './buddy.ts';

export { escapeHtml };

/** The SPA's light tokens, inlined; dark clients get the dark ones through DARK_CSS classes. */
export const EMAIL_LIGHT = T.light;

const D = T.dark;
/** A test pass's strip: the foil's amber edge on a sunken block, from the tokens alone. */
const TEST = {
  light: { bg: T.light.sunken, ink: T.light.strong, edge: T.light.foil3 },
  dark: { bg: D.sunken, ink: D.foil3, edge: D.foil3 },
};
/** The lockup's foil bar in mail: a solid violet, the gradient's stand-in (light, dark). */
const BAR = { light: T.light.foil2, dark: D.foil2 };
/** Static only: no @keyframes, no GIFs (motion-and-expression.md, Email). */
const DARK_CSS = `:root{color-scheme:light dark;supported-color-schemes:light dark}
@media (prefers-color-scheme:dark){
.e-page{background:${D.page}!important}
.e-card{background:${D.card}!important;border-color:${D.line}!important}
.e-seam{background-color:${D.card}!important;background-image:linear-gradient(115deg,${D.foil1},${D.foil2} 55%,${D.foil3})!important}
.e-text{color:${D.text}!important}
.e-strong{color:${D.strong}!important}
.e-muted,.e-muted a{color:${D.muted}!important}
.e-btn{background:${D.accent}!important;border-color:${D.accent}!important;color:${D.accentOn}!important}
.e-block{border-color:${D.lineStrong}!important;color:${D.text}!important}
.e-chip{background:${D.sunken}!important;color:${D.strong}!important}
.e-line{border-color:${D.line}!important}
.e-link{color:${D.accent}!important}
.e-test{background:${TEST.dark.bg}!important;border-color:${TEST.dark.edge}!important;color:${TEST.dark.ink}!important}
}`;

/**
 * Word-rendered Outlook only: 96 dpi so images keep their pixel boxes, no gaps beside nested tables,
 * and a system face, since it would fall back to Times for a stack it cannot read.
 */
const MSO_HEAD = `<!--[if mso]><xml><o:OfficeDocumentSettings><o:AllowPNG/><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml><style>table,td{mso-table-lspace:0pt;mso-table-rspace:0pt}body,table,td,p,a{font-family:'Segoe UI',Arial,sans-serif!important}</style><![endif]-->`;

/** The SPA's sans stack (Rubik first, then its metric fallback and the system faces). */
export const FONT = T.font.sans;
/** The kit radii in px: md for controls and chips, lg for tiles, xl for the card. */
export const RADIUS = T.radius;
export const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Liberation Mono',monospace";

/**
 * Scalable text: a px size first for clients that drop rem (Word), then the rem one, so a reader's
 * larger text setting grows it. The line height is a ratio, so it grows with it.
 */
export const scalable = (size: number, line: number) =>
  `font-size:${size}px;font-size:${size / 16}rem;line-height:${Math.round((line / size) * 100) / 100}`;

/** `font-size` and `line-height` of a type step. */
export const type = (step: keyof typeof T.text) => scalable(T.text[step].size, T.text[step].line);

/** Under the title on a test pass or bundle: the page's strip, as a block in the card. */
export const testNoteHtml = (text: string) =>
  `<p class="e-test" style="margin:0 0 16px;padding:6px 12px;background:${TEST.light.bg};border:1px solid ${TEST.light.edge};border-radius:${T.radius.md}px;color:${TEST.light.ink};${type('xs')};font-weight:${T.weight.medium};text-align:center">${escapeHtml(text)}</p>`;

/** The support line under a holder email: its html and its text, both empty without a contact. */
export function supportFooter(email: string | null, url: string | null) {
  const links = [
    email
      ? `<a href="mailto:${escapeHtml(email)}" class="e-muted" style="color:${EMAIL_LIGHT.muted}">${escapeHtml(email)}</a>`
      : '',
    url
      ? `<a href="${escapeHtml(url)}" class="e-muted" style="color:${EMAIL_LIGHT.muted}">${escapeHtml(url)}</a>`
      : '',
  ].filter(Boolean);
  const text = [email, url].filter(Boolean).join(' | ');
  return {
    html: links.length
      ? `<p class="e-muted" style="margin:12px 0 0;${type('xs')};color:${EMAIL_LIGHT.muted}">Questions: ${links.join(' | ')}</p>`
      : '',
    text: text ? [`Questions: ${text}`] : [],
  };
}

/** The card's h1: 24/32, semibold, tight, as the hosted card. */
export const titleHtml = (text: string, margin: string) =>
  `<h1 class="e-strong" style="margin:${margin};${type('2xl')};font-weight:${T.weight.semibold};letter-spacing:${T.tracking};color:${EMAIL_LIGHT.strong}">${text}</h1>`;

/**
 * A full-width 44 px link block (12 px padding, 20 px line): the kit Button's 14/500 type and
 * radius. `primary` fills it with the accent; else it is the outline variant, in neutral text.
 * Includes the `tail` px below it (24; 0 when it ends the card): a table cannot sit in a <p>, so Word gets a spacer row instead.
 */
export function buttonHtml(href: string, label: string, primary: boolean, tail = 24) {
  const c = EMAIL_LIGHT;
  const fill = primary ? c.accent : null;
  const ink = primary ? c.accentOn : c.text;
  const edge = primary ? c.accent : c.lineStrong;
  const cls = primary ? 'e-btn' : 'e-block';
  const link = escapeHtml(href);
  const text = escapeHtml(label);
  const look = `${fill ? `background:${fill}` : 'background:transparent'};color:${ink};border:1px solid ${edge}`;
  const anchor = `<a class="${cls}" href="${link}" style="display:block;${look};text-align:center;text-decoration:none;${type('sm')};font-weight:${T.weight.medium};padding:11px 24px;border-radius:${T.radius.md}px">${text}</a>`;
  // Word drops padding on an <a>: there the cell draws the fill, border and 44 px height, and the
  // link fills the cell (line-height = inner height).
  const inner = 42;
  const cell = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:separate"><tr><td class="${cls}" align="center" height="${inner}"${fill ? ` bgcolor="${fill}"` : ''} style="height:${inner}px;padding:0;${look}"><a class="${cls}" href="${link}" style="display:block;color:${ink};font-family:${FONT};font-size:${T.text.sm.size}px;line-height:${inner}px;mso-line-height-rule:exactly;font-weight:${T.weight.medium};text-align:center;text-decoration:none">${text}</a></td></tr>${tail ? `<tr><td height="${tail}" style="height:${tail}px;font-size:0;line-height:0">&nbsp;</td></tr>` : ''}</table>`;
  return `<!--[if !mso]><!--><p style="margin:0 0 ${tail}px">${anchor}</p><!--<![endif]--><!--[if mso]>${cell}<![endif]-->`;
}

/**
 * The outline button beside the Apple badge (the kit's `badge` size): the badge's box, and lg, the
 * radius step nearest its corner, so the two read as a pair. The cell draws the outline and sets the
 * height, so Outlook keeps the box (square, and only the label is the link there).
 */
export function badgeButtonHtml(href: string, label: string) {
  const c = EMAIL_LIGHT;
  const { width, height } = EMAIL_BADGE;
  const inner = height - 2;
  const r = T.radius.lg;
  return `<table role="presentation" width="${width}" cellspacing="0" cellpadding="0" style="width:${width}px;border-collapse:separate"><tr><td class="e-block" align="center" height="${inner}" style="height:${inner}px;padding:0;border:1px solid ${c.lineStrong};border-radius:${r}px"><a class="e-block" href="${escapeHtml(href)}" style="display:block;color:${c.text};font-family:${FONT};font-size:${T.text.sm.size}px;line-height:${inner}px;mso-line-height-rule:exactly;font-weight:${T.weight.medium};text-align:center;text-decoration:none;border-radius:${r}px">${escapeHtml(label)}</a></td></tr></table>`;
}

/** Two blocks one above the other, 12 px apart, left on the text edge. */
export const stackHtml = (first: string, second: string) =>
  `<table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 4px;border-collapse:collapse"><tr><td style="padding:0 0 12px">${first}</td></tr><tr><td style="padding:0">${second}</td></tr></table>`;

/** The org's web logo, drawn in the band, and the PassBook mark's level under the card. */
export interface EmailBrand {
  /** Absolute URL and the size to draw it at, in px. */
  logo: { url: string; width: number; height: number } | null;
  mark: 'full' | 'small' | 'none';
  /** The site's origin, for the mark image; without it the mark is the word. */
  base?: string;
}

/** The foot line for a mark level, or null at `none`: the text line, or the word where the mark is an image. */
export const markLine = (mark: EmailBrand['mark'] | undefined) => {
  const credit = passbookCredit(mark);
  return credit ? creditWords(credit) : null;
};

/** The mark as an image (light, with a dark swap) with the alt text `alt`. */
const markImageHtml = (base: string, alt: string) => {
  const { size } = EMAIL_MARK;
  const src = (scheme: 'light' | 'dark') =>
    escapeHtml(`${base}${markPath(scheme, 2)} 2x, ${base}${markPath(scheme, 3)} 3x`);
  return `<picture><source srcset="${src('dark')}" media="(prefers-color-scheme: dark)"><img src="${escapeHtml(`${base}${markPath('light', 2)}`)}" srcset="${src('light')}" alt="${alt}" width="${size}" height="${size}" border="0" style="display:inline-block;vertical-align:middle;width:${size}px;height:${size}px;border:0;outline:none;text-decoration:none"></picture>`;
};

const markHtml = (brand: EmailBrand | undefined) => {
  const credit = passbookCredit(brand?.mark);
  if (!credit) return '';
  const inner =
    credit.mark && brand?.base
      ? [
          credit.text && `${escapeHtml(credit.text)}&nbsp;`,
          markImageHtml(brand.base, credit.label ? '' : escapeHtml(credit.name)),
          credit.label && `&nbsp;${escapeHtml(credit.name)}`,
        ]
          .filter(Boolean)
          .join('')
      : escapeHtml(creditWords(credit));
  return `<tr><td class="e-muted" align="center" style="padding:16px 0 0;${type('xs')};color:${EMAIL_LIGHT.muted}">${inner}</td></tr>`;
};

/** Terms and Privacy under every email, after the credit. */
const legalHtml = (brand: EmailBrand | undefined) =>
  `<tr><td class="e-muted" align="center" style="padding:${passbookCredit(brand?.mark) ? 8 : 16}px 0 0;${type('xs')};color:${EMAIL_LIGHT.muted}">${LEGAL_LINKS.map((l) => `<a href="${escapeHtml(l.url)}" class="e-text" style="color:${EMAIL_LIGHT.text};text-decoration:underline">${escapeHtml(l.label)}</a>`).join(' | ')}</td></tr>`;

export interface ShellInput {
  lang: string;
  title: string;
  /** The band's name, at the wordmark's size: `PassBook` or the org name. */
  header: string;
  /** Optional 24 px image before the name (absolute URL). */
  headerMark?: string;
  /** A PassBook staff surface word (`SURFACE_WORDS`): the lockup's bar and word follow the name. Never with `brand`. */
  surface?: string;
  /** The org's web logo and mark level (`emailBrandOf`): the logo replaces the name, the mark ends the column. */
  brand?: EmailBrand;
  /** The mascot, 96 px, seated on the card's top edge at the right. `base`: PUBLIC_BASE_URL. */
  buddy?: { base: string; mood: EmailMood };
  /** Content of the card body, already escaped. */
  body: string;
}

/** Body padding; the band's left text inset matches it, like the hosted card. */
const PAD = 24;
const FOIL = 2;
/** The page's gutter beside the column, and the column's width. */
const GUTTER = 16;
const COLUMN = 480;

/**
 * Shared by the sign-in and pass emails, laid out as the hosted card (src/worker/ssr/hosted.ts):
 * the band on the page (wordmark left, the buddy right), then the card with its foil edge, the
 * buddy's legs over it, and the body. A fluid 480 px column.
 */
export function emailShell(input: ShellInput): string {
  const c = EMAIL_LIGHT;
  const r = T.radius.xl;
  const art = input.buddy ? { ...EMAIL_BUDDY.m, ...input.buddy } : null;
  const lineHeight = T.text.xl.line;
  const name = `font-size:${T.text.xl.size}px;line-height:${T.text.xl.line}px;mso-line-height-rule:exactly;font-weight:${T.weight.semibold};letter-spacing:${T.tracking};color:${c.strong}`;
  // A long name wraps beside the mark, which stays on its first line, not under it.
  const logo = input.brand?.logo;
  // The Rule in mail: a solid bar cell and the word, table-safe (no gradient, no clip).
  const word = T.text.xl.size * 0.6875;
  const surfaceCells =
    input.surface && !input.brand && input.headerMark
      ? `<td class="e-sf" width="${Math.round(T.text.xl.size * 0.625)}" style="width:${Math.round(T.text.xl.size * 0.625)}px;font-size:0;line-height:0">&nbsp;</td><td class="e-bar e-sf" width="3" valign="middle" style="width:3px;padding:0;background-color:${BAR.light};font-size:0;line-height:0;mso-line-height-rule:exactly" bgcolor="${BAR.light}"><div style="width:3px;height:${Math.round(T.text.xl.size * 0.875)}px;font-size:0;line-height:0">&nbsp;</div></td><td class="e-muted e-sf" valign="middle" style="padding:0 0 0 ${Math.round(word)}px;font-size:${word}px;line-height:${T.text.xl.line}px;mso-line-height-rule:exactly;font-weight:${T.weight.semibold};letter-spacing:0.1em;text-transform:uppercase;color:${c.muted}">${escapeHtml(input.surface.toUpperCase())}</td>`
      : '';
  const wordmark = logo
    ? `<img src="${escapeHtml(logo.url)}" alt="${escapeHtml(input.header)}" width="${logo.width}" height="${logo.height}" style="display:block;width:${logo.width}px;height:${logo.height}px;border:0">`
    : input.headerMark
      ? `<table role="presentation" cellspacing="0" cellpadding="0"><tr><td valign="top" style="padding:2px 10px 0 0;vertical-align:top;font-size:0;line-height:0"><img src="${escapeHtml(input.headerMark)}" alt="" width="24" height="24" style="display:block;width:24px;height:24px;border:0;border-radius:${T.radius.md}px"></td><td class="e-strong" style="${name}">${escapeHtml(input.header)}</td>${surfaceCells}</tr></table>`
      : escapeHtml(input.header);
  // The pocket's ink lines up with the body inset; the name's first line with the buddy's face.
  // Alone, the band is the hosted 56 px.
  const inset = art ? PAD - art.clear : 0;
  const band = art
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td class="e-strong" valign="bottom" style="padding:0 0 ${art.face - lineHeight / 2}px ${PAD + 1}px;${name};vertical-align:bottom">${wordmark}</td><td valign="bottom" align="right" width="${art.width}" style="width:${art.width}px;padding:0 ${inset}px 0 0;vertical-align:bottom;font-size:0;line-height:0">${buddySliceHtml(art.base, art.mood, 'top')}</td></tr></table>`
    : `<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td class="e-strong" style="padding:14px 0 14px ${PAD + 1}px;${name}">${wordmark}</td></tr></table>`;
  const gradient = `background-image:linear-gradient(115deg,${c.foil1},${c.foil2} 55%,${c.foil3});background-size:100% ${FOIL}px;background-repeat:no-repeat;border-radius:${r}px ${r}px 0 0`;
  // The foil: a gradient where clients draw one, else the first foil colour (Outlook). Under the
  // buddy the row is the legs' height, so Outlook gets a 2 px row of its own above it.
  const msoFoil = `<!--[if mso]><tr><td height="${FOIL}" bgcolor="${c.foil1}" style="height:${FOIL}px;background:${c.foil1};font-size:0;line-height:${FOIL}px;mso-line-height-rule:exactly">&nbsp;</td></tr><![endif]-->`;
  const seam = art
    ? `${msoFoil}<tr><td class="e-seam" align="right" valign="top" style="height:${art.legs}px;padding:0 ${inset - 1}px 0 0;background-color:${c.card};${gradient};font-size:0;line-height:0">${buddySliceHtml(art.base, art.mood, 'legs')}</td></tr>`
    : `<tr><td class="e-seam" height="${FOIL}" style="height:${FOIL}px;background-color:${c.foil1};${gradient};font-size:0;line-height:${FOIL}px;mso-line-height-rule:exactly">&nbsp;</td></tr>`;
  const top = art ? PAD - art.legs : PAD - FOIL;
  // Outlook ignores max-width: a fixed ghost table holds the column there.
  return `<!doctype html>
<html lang="${escapeHtml(input.lang)}" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(input.title)}</title>
${MSO_HEAD}
<style>${DARK_CSS}${surfaceCells ? `\n@media (prefers-color-scheme:dark){.e-bar{background-color:${BAR.dark}!important}}\n@media (max-width:420px){.e-sf{display:none!important}}` : ''}</style>
</head>
<body class="e-page" style="margin:0;padding:0;background:${c.page};color:${c.text};font-family:${FONT};-webkit-text-size-adjust:100%;text-size-adjust:100%">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${c.page}" class="e-page" style="background:${c.page}">
<tr><td align="center" style="padding:${PAD}px ${GUTTER}px">
<!--[if mso]><table role="presentation" width="${COLUMN}" align="center" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="width:100%;max-width:${COLUMN}px">
<tr><td>${band}</td></tr>
<tr><td>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="${c.card}" class="e-card" style="width:100%;background:${c.card};border:1px solid ${c.line};border-top:0;border-radius:${r}px;border-collapse:separate;overflow:hidden">
${seam}
<tr><td class="e-text" style="padding:${top}px ${PAD}px ${PAD}px;color:${c.text};font-family:${FONT};border-radius:0 0 ${r}px ${r}px">
${input.body}
</td></tr>
</table>
</td></tr>
${markHtml(input.brand)}
${legalHtml(input.brand)}
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}
