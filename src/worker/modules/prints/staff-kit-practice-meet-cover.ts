import { COACH_COPY, ROLE_NAME } from '../../../shared/copy/scan-practice.ts';
import { COLORS } from './pdf-kit.ts';
import { readableOn } from './staff-kit-furniture.ts';
import { ruleColor, tickBox } from './staff-kit-guide.ts';
import { logoTile } from './staff-kit-image.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import { MEET_COPY } from './staff-kit-practice-copy-meet.ts';
import { factsOf } from './staff-kit-practice-facts.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { coach, heading, pillRow, table, words } from './staff-kit-practice-meet-ui.ts';
import { pt, typeStyle } from './staff-kit-tokens.ts';

/** Where each part of the pack sits, 1-based page numbers. */
export interface PackParts {
  meet: [number, number];
  rehearse: [number, number];
  real: [number, number] | null;
  wrong: [number, number] | null;
  /** The back page, once there is one; the cover lists it then. */
  curtain: number | null;
  /** First page of a role's practice, by role. */
  role: { desk?: number | undefined; manager?: number | undefined; lobby?: number | undefined };
  drill: number | null;
}

const p = (n: number): string => `${MEET_COPY.page}${n}`;
const span = (r: [number, number]): string => (r[0] === r[1] ? p(r[0]) : `${p(r[0])}-${r[1]}`);

/** The cover: whose door this is, who it is for, and what is inside. Drawn last so the page numbers are known. */
export function coverPage(
  c: { page: Flow['page']; y: number },
  f: Flow,
  input: PracticeInput,
  parts: PackParts,
): void {
  const m = f.meta;
  const facts = factsOf(input);
  f.at(c, () => {
    const x = f.g.x;
    let y = f.y + 4;
    const s = 16;
    logoTile(f.page, { x, y, w: s, h: s }, m, readableOn(m.accent));
    const eye = { ...typeStyle('eyebrow'), color: ruleColor(m) };
    f.page.text(input.title, x + s + 4, y + 1, eye);
    f.page.text(m.orgName, x + s + 4, y + 6, typeStyle('action', m.size));
    y += s + 10;
    const display = typeStyle('display', m.size);
    y += f.page.para(m.sessionName, x, y, f.g.w, display, 2) + 3;
    const when = [m.today, m.hoursToday].filter(Boolean).join(' · ');
    f.page.text(when, x, y, typeStyle('body', m.size));
    y += 14;
    f.y = y;
    heading(f, MEET_COPY.forLabel);
    pillRow(f, [
      ...(facts.scanner ? [ROLE_NAME.scanner] : []),
      ...(facts.desk ? [ROLE_NAME.desk] : []),
      ...(facts.manager ? [ROLE_NAME.manager] : []),
      ...(facts.lobby ? [MEET_COPY.lobby] : []),
    ]);
    f.y += 4;
    heading(f, MEET_COPY.inGuide);
    const min = (n: number): string => `${n} ${MEET_COPY.min}`;
    const rows: string[][] = [
      [MEET_COPY.part.meet, `${min(4)} · ${span(parts.meet)}`],
      [MEET_COPY.part.rehearse, `${min(10)} · ${span(parts.rehearse)}`],
      ...(parts.real ? [[MEET_COPY.part.real, `${MEET_COPY.read} · ${span(parts.real)}`]] : []),
      ...(parts.wrong ? [[MEET_COPY.part.wrong, `${min(4)} · ${span(parts.wrong)}`]] : []),
      ...(parts.curtain ? [[MEET_COPY.part.curtain, `${min(2)} · ${p(parts.curtain)}`]] : []),
    ];
    table(f, [0.6, 0.4], rows);
    f.y += 4;
    words(f, PACK_COPY.stays, { semi: true });
    f.y += 6;
    coach(f, 'wave', MEET_COPY.coachCover);
  });
}

/** The first page of the pack's own work: what to bring, the timeline and the sign-off. */
export function runSheet(f: Flow, input: PracticeInput, parts: PackParts): void {
  const facts = factsOf(input);
  const r = MEET_COPY.run;
  heading(f, r.need);
  const cap = typeStyle('body', f.meta.size);
  const needs = [
    `${r.needScanner}. ${COACH_COPY.needsTestScanner}`,
    `${r.needGuide}. ${COACH_COPY.noPrintout}.`,
    r.needPocket,
    ...(facts.approval ? [r.needManager] : []),
  ];
  for (const n of needs) {
    f.need(7);
    tickBox(f.page, f.g.x, f.y + 0.5, ruleColor(f.meta));
    f.y += f.page.para(n, f.g.x + 7, f.y, f.g.w - 7, cap) + 1.5;
  }
  f.y += 3;
  heading(f, r.timeline);
  const role = parts.role;
  const roles = [
    role.desk ? `${ROLE_NAME.desk} ${p(role.desk)}` : '',
    role.manager ? `${ROLE_NAME.manager} ${p(role.manager)}` : '',
    role.lobby ? `${MEET_COPY.lobby} ${p(role.lobby)}` : '',
  ].filter(Boolean);
  table(
    f,
    [0.18, 0.55, 0.27],
    [
      ['0:00', r.meet, span(parts.meet)],
      ['4:00', r.round, p(parts.rehearse[0])],
      ...(roles.length ? [['9:00', r.role, roles.join(' · ')]] : []),
      ...(parts.drill ? [['15:00', r.drill, p(parts.drill)]] : []),
      ['19:00', r.signOff, ''],
    ],
  );
  if (facts.required) {
    f.y += 2;
    words(f, COACH_COPY.practiceFirst, { semi: true });
  }
  f.y += 3;
  heading(f, r.signOff);
  const colW = (f.g.w - 8) / 2;
  const small = typeStyle('caption', f.meta.size);
  for (let i = 0; i < 8; i++) {
    f.need(9);
    const x = f.g.x + (i % 2) * (colW + 8);
    tickBox(f.page, x, f.y, ruleColor(f.meta));
    f.page.line(x + 7, f.y + 5, x + colW, f.y + 5, COLORS.ink, pt(0.5));
    if (i < 2) f.page.text(r.name, x + 7, f.y - 0.5, small);
    if (i % 2 === 1) f.y += 9;
  }
  words(f, `${r.signLine} ${r.signConsole}`);
  f.y += 2;
  coach(f, 'ready', MEET_COPY.coachRun);
}
