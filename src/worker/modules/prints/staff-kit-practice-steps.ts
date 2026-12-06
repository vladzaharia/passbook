import { ROUND_COPY } from '../../../shared/copy/scan-practice.ts';
import { ROLE_NAME } from '../../../shared/copy/scan-practice-cards.ts';
import { PRESET_COPY } from '../../../shared/copy/scan-practice-presets.ts';
import {
  PERSONAS,
  type PersonaId,
  PRACTICE_GUEST_EMAIL,
  PRACTICE_MANAGER_PIN,
} from '../../../shared/staff-training/personas.ts';
import { fillExample, PACK_COPY, SOUND } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import { codeAreaMm } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import {
  happenedOf,
  personaCode,
  type RoundId,
  roundName,
  stepsOf,
  stepWords,
  TEXT,
} from './staff-kit-practice-rounds.ts';
import {
  chip,
  coach,
  drawTable,
  footBoxes,
  noteBox,
  TABLE_COPY,
  type TRow,
} from './staff-kit-practice-table.ts';
import { typeStyle } from './staff-kit-tokens.ts';

/** Steps from this index on are read, not rehearsed: they need no practice code. */
const READ_FROM: Partial<Record<RoundId, number>> = { desk: 4, kiosk: 5 };

export const COACH: Record<'scanner' | 'desk' | 'approval' | 'kiosk', string> = {
  scanner: 'Wrong button? Good. Now you know it.',
  desk: 'Problems empty means you are done.',
  approval: 'Read what you approve. It is your name.',
  kiosk: 'Pause at close. Never Unpair.',
};

/** The table rows of one round: each step with its code, action and the verdict it ends on. Later steps reuse a code with "Same code". */
export function stepRows(input: PracticeInput, id: RoundId): TRow[] {
  const preset = PRESET_COPY[input.preset];
  const scenario = id === 'scanner' ? preset.scanner : preset.desk;
  const template = input.templates[0]?.name ?? 'Pass';
  const readFrom = READ_FROM[id] ?? Number.POSITIVE_INFINITY;
  const shown = new Map<PersonaId, number>();
  const rows: TRow[] = [];
  stepsOf(id, input).forEach((s, i) => {
    const copy = TEXT[s.id];
    if (!copy) return;
    const n = i + 1;
    const rehearse = i < readFrom;
    const codes = [];
    const notes: string[] = [];
    for (const p of s.passes) {
      const seen = shown.get(p);
      if (seen !== undefined) {
        notes.push(`${TABLE_COPY.sameCode}: ${PERSONAS[p].label ?? p}, ${TABLE_COPY.step} ${seen}`);
        continue;
      }
      const c = rehearse ? personaCode(input, p) : null;
      if (c) {
        codes.push(c);
        shown.set(p, n);
      } else if (rehearse && p === 'morgan')
        notes.push(PACK_COPY.type.replace('{name}', PRACTICE_GUEST_EMAIL));
      else if (rehearse && PERSONAS[p].name)
        notes.push(
          PACK_COPY.type.replace('{name}', (PERSONAS[p].name.split(' ')[0] ?? '').toLowerCase()),
        );
    }
    const v = s.verdict ? stepWords(s.id, s.verdict, template) : null;
    const base: TRow = {
      disc: id === 'approval' ? String.fromCharCode(64 + n) : String(n),
      title: copy.title,
      icon: s.icon,
      doText: fillExample(copy.instruction, { scenario, n: '3', action: 'Check in' }),
      ...(v && s.verdict
        ? { tag: v, tone: s.verdict.tone, sound: SOUND[s.verdict.tone] }
        : { seeText: happenedOf(s.id, fillExample(copy.happened, { scenario, n: '3' })) }),
      ...(rehearse ? { tick: true } : { read: true }),
    };
    const [first, second] = codes;
    rows.push({
      ...base,
      ...(first ? { code: first } : {}),
      ...(notes.length ? { scanText: notes } : {}),
    });
    // A second code gets its own row beneath: the step and both codes stay together on the page.
    if (second) rows.push({ code: second });
  });
  return rows;
}

/** The practice round of one role: a page that never splits a step from its code. */
export function roundPage(f: Flow, input: PracticeInput, id: RoundId): void {
  f.start(roundName(id));
  chip(f, `${PACK_COPY.eyebrow} · ${ROUND_COPY[id].minutes} ${TABLE_COPY.minutes}`);
  noteBox(f, `${PACK_COPY.codesHere} ${ROLE_NAME[ROLE_BY_ROUND[id]]}.`);
  if (stepsOf(id, input).some((s) => s.actions.includes('manager_pin')))
    noteBox(f, PACK_COPY.manager.replace('{pin}', PRACTICE_MANAGER_PIN), false);
  const area = codeAreaMm(f.meta.size, f.g.page.w > 250);
  if (id === 'scanner')
    footBoxes(f, [{ text: PACK_COPY.aim }, { text: PACK_COPY.noCode, dash: true }]);
  drawTable(f, stepRows(input, id), area);
  if (id === 'scanner') coach(f, COACH.scanner, 'happy');
  else if (id === 'desk') {
    f.need(10);
    f.page.text(TABLE_COPY.finish, f.g.x, f.y, typeStyle('body', f.meta.size));
    coach(f, COACH.desk, 'ready');
  } else if (id === 'kiosk') coach(f, COACH.kiosk, 'wave');
}

const ROLE_BY_ROUND = {
  scanner: 'scanner',
  desk: 'desk',
  approval: 'manager',
  kiosk: 'kiosk',
} as const;
