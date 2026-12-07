import { COLORS } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import { SPIKE_OUT } from './staff-kit-guide.ts';
import { foldHeight } from './staff-kit-practice-art.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import {
  CODE_CLEAR,
  codeAreaMm,
  codeDrawing,
  codeOuter,
  type Flow,
} from './staff-kit-practice-flow.ts';
import { formsPage } from './staff-kit-practice-forms.ts';
import {
  CARD,
  cardAt,
  head,
  headWidth,
  labels,
  PHONE,
  type PhoneId,
  personaChip,
  phoneRow,
  phonesOf,
  scale,
} from './staff-kit-practice-forms-parts.ts';
import type { PracticeInput, PracticeTemplate } from './staff-kit-practice-input.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Space between the phones of a row and the card. */
const GAP = 4;
/** Codes on one page stand at least 1.5 in apart. */
const APART = CODE_CLEAR + 0.6;

/**
 * The forms pages: the first template on its own page, then templates without Paper two to a page where
 * both fit, so no page is half empty. A template left on its own keeps its own page.
 */
export function formsPages(f: Flow, input: PracticeInput): void {
  const ts = input.templates;
  let top = 0;
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i] as PracticeTemplate;
    const u = ts[i + 1];
    if (i > 0 && u && plan(f, t, u, input, top)) {
      pairPage(f, t, u, input);
      i++;
    } else top = formsPage(f, t, input, i === 0);
  }
}

/**
 * The phones of one template on a shared page: no email beside a card, then as many as fit with their codes
 * far enough apart. The template's own page shows every form.
 */
function rowPhones(f: Flow, t: PracticeTemplate): PhoneId[] {
  const card = t.forms.includes('card');
  const ids = phonesOf(t).filter((id) => !card || id !== 'email');
  const pw = PHONE.w * pairScale(f);
  const width = (n: number) => n * pw + (card ? CARD.w + GAP : 0) + (n - 1) * phoneGap(f, pw);
  while (ids.length > 1 && width(ids.length) > f.g.w) ids.pop();
  return ids;
}

/** The phone scale on a shared page: small enough for two phones and the card, large enough for the code. */
function pairScale(f: Flow): number {
  return Math.max(f.g.page.w > 250 ? 0.9 : 0.6, (outer(f) + 2 * SPIKE_OUT + 9) / PHONE.w);
}

const outer = (f: Flow): number =>
  codeOuter(codeDrawing('P'), codeAreaMm(f.meta.size, f.g.page.w > 250)).outer;

/** The least space between two phones, so their codes stand far enough apart. */
const phoneGap = (f: Flow, pw: number): number => Math.max(GAP, APART - (pw - outer(f)));

function rowHeight(f: Flow, t: PracticeTemplate, input: PracticeInput, k: number): number {
  const code = input.codes.byTemplate[t.id];
  const ids = rowPhones(f, t);
  const pw = PHONE.w * k;
  const crop = Math.max(
    0,
    ...ids.map((id) => foldHeight(f, id, t.art, id === 'email' ? undefined : code, pw, false)),
  );
  const lab = 3 + head(f, 'wallet', 0, 0, 100, false) + scale(f, '', 0, 0, false);
  const ask = ids.includes('email') ? 9 : 0;
  const card = t.forms.includes('card')
    ? CARD.h + labels(f, 'card', 0, 0, CARD.w + 20, '', code ? 'x' : '', false)
    : 0;
  return (
    f.page.pen.lineHeight(typeStyle('heading', f.meta.size)) + 2 + Math.max(crop + lab + ask, card)
  );
}

/** Whether `a` and `b` share a page: neither has Paper and both rows fit. */
function plan(
  f: Flow,
  a: PracticeTemplate,
  b: PracticeTemplate,
  input: PracticeInput,
  top: number,
): boolean {
  if (!top) return false;
  if ([a, b].some((t) => t.forms.includes('paper'))) return false;
  const k = pairScale(f);
  const h = rowHeight(f, a, input, k) + 7 + rowHeight(f, b, input, k);
  return top + h <= contentBottom(f.g);
}

/** Two templates on one page, each a row: its phones folded under their codes, then its card. */
function pairPage(f: Flow, a: PracticeTemplate, b: PracticeTemplate, input: PracticeInput): void {
  f.start(`${a.name} · ${b.name}`, true, MEET_COPY.part.meet);
  personaChip(f);
  const k = pairScale(f);
  const pw = PHONE.w * k;
  const name = typeStyle('heading', f.meta.size);
  [a, b].forEach((t, r) => {
    if (r) {
      f.page.line(f.g.x, f.y + 2, f.g.x + f.g.w, f.y + 2, COLORS.hair, pt(0.75));
      f.y += 7;
    }
    const code = input.codes.byTemplate[t.id];
    f.page.text(t.name, f.g.x, f.y, name);
    const top = f.y + f.page.pen.lineHeight(name) + 2;
    const ids = rowPhones(f, t);
    const card = t.forms.includes('card');
    const last = Math.max(pw, headWidth(f, ids[ids.length - 1] ?? 'page'));
    const gap = card
      ? phoneGap(f, pw)
      : Math.max(
          phoneGap(f, pw),
          (f.g.w - (ids.length - 1) * pw - last) / Math.max(1, ids.length - 1),
        );
    const xs = ids.map((_, i) => f.g.x + i * (pw + gap));
    let bottom = phoneRow(f, t, ids, xs, top, k, true, code, false);
    if (card) {
      const cx = Math.min(f.g.x + ids.length * (pw + gap) + 8, f.g.x + f.g.w - CARD.w);
      bottom = Math.max(bottom, top + cardAt(f, t, code, cx, top, CARD.w + 4));
    }
    f.y = bottom;
  });
}
