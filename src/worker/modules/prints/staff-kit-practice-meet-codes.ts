import { COLORS } from './pdf-kit.ts';
import { passFace } from './staff-kit-practice-art.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { coach, heading, table, words } from './staff-kit-practice-meet-ui.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

const EYEBROW = MEET_COPY.part.meet;
const FACE = { w: 40.64, h: 25.4 };

/** F. Codes at this door: every kind of code a guest may hold here, how it looks and how it fails. */
export function codesPage(f: Flow, input: PracticeInput): void {
  const facts = factsOf(input);
  const c = MEET_COPY.codes;
  f.start(c.title, true, EYEBROW);
  words(f, c.lead, { semi: true });
  table(
    f,
    [0.15, 0.25, 0.2, 0.4],
    [
      c.wallet,
      ...(facts.live ? [c.live] : []),
      ...(facts.trueTag ? [c.trueTag] : []),
      ...(facts.basicTag ? [c.basic] : []),
      ...(facts.quad ? [c.quad] : []),
      ...(facts.print ? [c.print] : []),
    ],
  );
  words(f, c.same);
  if (facts.trueTag || facts.basicTag) words(f, c.offline);
  f.y += 2;
  coach(f, 'happy', facts.live ? MEET_COPY.coachCodes : MEET_COPY.coachCodesPlain);
}

/** G. Accepted passes: each template's wallet front with its forms. */
export function acceptedPage(f: Flow, input: PracticeInput): void {
  const a = MEET_COPY.accepted;
  f.start(a.title, true, EYEBROW);
  words(f, a.lead, { semi: true });
  const gap = 6;
  const cols = 3;
  const cw = (f.g.w - gap * (cols - 1)) / cols;
  const cap = typeStyle('caption', f.meta.size);
  const act = typeStyle('action', f.meta.size);
  const shown = input.templates.slice(0, 9);
  const names = (t: PracticeInput['templates'][number]): string =>
    t.forms
      .map((x) => a.forms[x as keyof typeof a.forms] ?? '')
      .filter(Boolean)
      .join(' · ');
  const rows: PracticeInput['templates'][] = [];
  for (let i = 0; i < shown.length; i += cols) rows.push(shown.slice(i, i + cols));
  for (const row of rows) {
    const h = FACE.h + 22;
    f.need(h);
    row.forEach((t, i) => {
      const x = f.g.x + i * (cw + gap);
      passFace(f, t.art, { x, y: f.y, w: FACE.w, h: FACE.h }, undefined, true);
      const box = { x: x + FACE.w - 13, y: f.y + FACE.h - 13, w: 11, h: 11 };
      f.page.poly(
        [
          [box.x, box.y],
          [box.x + box.w, box.y],
          [box.x + box.w, box.y + box.h],
          [box.x, box.y + box.h],
        ],
        { fill: '#FFFFFF', hatch: { color: '#c9ced8', gap: pt(4), w: pt(1) } },
      );
      f.page.rect(box, { stroke: COLORS.ink, w: pt(0.5) });
      f.page.text(
        a.code,
        box.x,
        box.y + (box.h - f.page.pen.lineHeight(cap)) / 2,
        cap,
        'center',
        box.w,
      );
      f.page.text(t.name, x, f.y + FACE.h + 1.5, act, 'left', cw);
      f.page.para(names(t), x, f.y + FACE.h + 1.5 + f.page.pen.lineHeight(act), cw, cap, 3);
    });
    f.y += h;
  }
  heading(f, a.forms.email);
  words(f, a.email);
  f.y += 2;
  coach(f, 'ready', MEET_COPY.coachAccepted);
}
