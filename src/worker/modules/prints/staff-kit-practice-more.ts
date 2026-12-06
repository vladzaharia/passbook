import { CHAPTER_COPY } from '../../../shared/copy/scan-practice.ts';
import { MODULE_COPY } from '../../../shared/copy/scan-practice-modules.ts';
import { PERSONAS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import { MODULE_STEPS } from '../../../shared/staff-training/rounds.ts';
import { KIT_PRINT_COPY } from './staff-kit-copy.ts';
import { type SRow, stepPages } from './staff-kit-fb-steps.ts';
import { SOUND } from './staff-kit-practice-copy.ts';
import type { Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { personaCode, stepsOf, stepWords } from './staff-kit-practice-rounds.ts';
import { chip, TABLE_COPY } from './staff-kit-practice-table.ts';

const CHAPTERS = [
  { m: 'ins_outs', persona: 'p1' },
  { m: 'groups', persona: 'p5' },
  { m: 'offline', persona: 'p1' },
] as const satisfies readonly { m: keyof typeof CHAPTER_COPY; persona: PersonaId }[];

/** Modules that only read a card: shown as a read row when the door has them on. */
const READ_ONLY = ['tags', 'badges', 'counter', 'pickup'] as const;

/** Rows of More practice: the chapters the scanner round had no room for, then the read-only modules. */
function moreRows(input: PracticeInput): SRow[] {
  const inRound = new Set(stepsOf('scanner', input).map((s) => s.id));
  const rows: SRow[] = [];
  const used = new Set<PersonaId>();
  const template = input.templates[0]?.name ?? 'Pass';
  for (const { m, persona } of CHAPTERS) {
    if (!input.door.modules.includes(m)) continue;
    const step = MODULE_STEPS[m];
    if (step && inRound.has(step.id)) continue;
    const guide = MODULE_COPY[m].guide;
    const code = personaCode(input, persona);
    const key = {
      key: PERSONAS[persona].label ?? persona,
      name: (PERSONAS[persona].name ?? '').replace(/ Practice$/, ''),
    };
    const fresh = code && !used.has(persona);
    used.add(persona);
    const v = step?.verdict ? stepWords(step.id, step.verdict, template) : null;
    rows.push({
      disc: String(rows.length + 1),
      title: CHAPTER_COPY[m],
      ...(step?.icon ? { icon: step.icon } : {}),
      ...(guide?.body ? { doText: guide.body } : {}),
      keys: code ? [key] : [],
      notes: [],
      codes: code && fresh ? [{ drawing: code.drawing, ...key }] : [],
      ...(v && step?.verdict
        ? { tag: v, tone: step.verdict.tone, sound: SOUND[step.verdict.tone] }
        : m === 'offline'
          ? { seeText: KIT_PRINT_COPY.doorRows.offline.value[input.door.offline] }
          : {}),
      tick: true,
    });
  }
  for (const m of READ_ONLY) {
    const guide = MODULE_COPY[m].guide;
    if (!input.door.modules.includes(m) || !guide) continue;
    rows.push({
      disc: String(rows.length + 1),
      title: guide.title,
      doText: guide.body,
      keys: [],
      notes: [],
      codes: [],
      tick: false,
    });
  }
  return rows;
}

/** More practice: chapters that had no room in the round. Omitted when there are none. */
export function morePage(f: Flow, input: PracticeInput): void {
  const rows = moreRows(input);
  if (rows.length === 0) return;
  f.start(TABLE_COPY.more);
  chip(f, TABLE_COPY.read);
  stepPages(f, rows);
}
