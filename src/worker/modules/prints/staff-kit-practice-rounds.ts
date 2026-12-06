import type { TrainingRole } from '../../../shared/contracts/scan-practice.ts';
import { SCAN_REASON_VARIANTS, TYPED_NUMBER_FLAG } from '../../../shared/copy/scan.ts';
import { ROUND_COPY } from '../../../shared/copy/scan-practice.ts';
import { ROLE_NAME } from '../../../shared/copy/scan-practice-cards.ts';
import { PRESET_COPY } from '../../../shared/copy/scan-practice-presets.ts';
import { SCANNER_STEP_COPY, type StepCopy } from '../../../shared/copy/scan-practice-steps.ts';
import { OTHER_STEP_COPY } from '../../../shared/copy/scan-practice-steps-b.ts';
import {
  PERSONAS,
  type PersonaId,
  PRACTICE_GUEST_EMAIL,
  PRACTICE_MANAGER_PIN,
} from '../../../shared/staff-training/personas.ts';
import type { PracticeStepDef } from '../../../shared/staff-training/round-types.ts';
import { ROUNDS, scannerRoundSteps } from '../../../shared/staff-training/rounds.ts';
import type { VerdictRef } from '../../../shared/staff-training/rule.ts';
import { COLORS } from './pdf-kit.ts';
import { contentBottom } from './staff-kit-furniture.ts';
import {
  fillExample,
  PACK_COPY,
  SOUND,
  type TagWords,
  verdictWords,
} from './staff-kit-practice-copy.ts';
import { codeDrawing, type Flow } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import { type RowCode, row } from './staff-kit-practice-row.ts';
import { typeStyle } from './staff-kit-tokens.ts';

const TEXT = { ...SCANNER_STEP_COPY, ...OTHER_STEP_COPY } as Record<string, StepCopy>;

export type RoundId = 'scanner' | 'desk' | 'approval' | 'kiosk';
const ROLE_OF: Record<RoundId, TrainingRole> = {
  scanner: 'scanner',
  desk: 'desk',
  approval: 'manager',
  kiosk: 'kiosk',
};

/** "P1 · Taylor Practice": the label under a code. */
export const personaLabel = (id: PersonaId): string =>
  [PERSONAS[id].label, PERSONAS[id].name].filter(Boolean).join(' · ');

function personaCode(input: PracticeInput, id: PersonaId): RowCode | null {
  if (id === 'morgan') return null;
  const text = id === 'p4' ? input.codes.notFound : input.codes.byPersona[id];
  return text ? { drawing: codeDrawing(text), label: personaLabel(id) } : null;
}

const stepsOf = (id: RoundId, input: PracticeInput): readonly PracticeStepDef[] =>
  id === 'scanner' ? scannerRoundSteps(input.door.modules) : ROUNDS[id];

/** The rounds whose role is on, in print order. */
export const roundsOn = (input: PracticeInput): RoundId[] =>
  (['scanner', 'desk', 'approval', 'kiosk'] as const).filter(
    (r) => input.door.setup.roles.includes(ROLE_OF[r]) && (r !== 'kiosk' || input.lobby),
  );

export const roundName = (id: RoundId): string =>
  id === 'kiosk' ? PACK_COPY.lobby : ROUND_COPY[id].name;

/** A typed number reads Typed number, Check ID. The app picks that line from the flag. */
function stepWords(id: string, v: VerdictRef, template: string): TagWords {
  if (id === 'scanner.wont_scan')
    return {
      ...verdictWords(v, { template }),
      head: TYPED_NUMBER_FLAG,
      sub: SCAN_REASON_VARIANTS.check_required.typedNumber,
    };
  return verdictWords(v, { template });
}

/** "Track ticked." is a UI state, not print copy. */
const happenedOf = (id: string, text: string): string =>
  id === 'kiosk.recover' ? PACK_COPY.lostTablet : text;

/** One practice round: each step with its code, its action and the verdict it ends on. */
export function round(f: Flow, input: PracticeInput, id: RoundId): void {
  f.start(roundName(id));
  const body = typeStyle('body', f.meta.size);
  f.page.icon('flask-conical', f.g.x, f.y, 4.5, COLORS.ink);
  f.y +=
    Math.max(
      5,
      f.page.para(
        `${PACK_COPY.codesHere} ${ROLE_NAME[ROLE_OF[id]]}.`,
        f.g.x + 7,
        f.y,
        f.g.w - 7,
        body,
        2,
      ),
    ) + 3;
  const steps = stepsOf(id, input);
  if (steps.some((s) => s.actions.includes('manager_pin'))) {
    f.y +=
      f.page.para(
        PACK_COPY.manager.replace('{pin}', PRACTICE_MANAGER_PIN),
        f.g.x,
        f.y,
        f.g.w,
        body,
        2,
      ) + 3;
  }
  const preset = PRESET_COPY[input.preset];
  const scenario = id === 'scanner' ? preset.scanner : preset.desk;
  const template = input.templates[0]?.name ?? 'Pass';
  const shown = new Set<PersonaId>();
  steps.forEach((s, i) => {
    const copy = TEXT[s.id];
    if (!copy) return;
    const codes: RowCode[] = [];
    const notes: string[] = [];
    for (const p of s.passes) {
      if (shown.has(p)) notes.push(PERSONAS[p].label ?? p);
      else {
        const c = personaCode(input, p);
        if (c) {
          codes.push(c);
          shown.add(p);
        } else if (p === 'morgan')
          notes.push(PACK_COPY.type.replace('{name}', PRACTICE_GUEST_EMAIL));
        else if (PERSONAS[p].name)
          notes.push(PACK_COPY.type.replace('{name}', PERSONAS[p].name.split(' ')[0] ?? ''));
      }
    }
    let doText = fillExample(copy.instruction, { scenario, n: '3', action: 'Check in' });
    if (notes.length > 0) doText += ` (${notes.join(', ')})`;
    const v = s.verdict ? stepWords(s.id, s.verdict, template) : null;
    row(f, {
      disc: String(i + 1),
      title: copy.title,
      icon: s.icon,
      doText,
      ...(v && s.verdict
        ? { tag: v, tone: s.verdict.tone, sound: SOUND[s.verdict.tone] }
        : { seeText: happenedOf(s.id, fillExample(copy.happened, { scenario, n: '3' })) }),
      codes: codes.slice(0, 2),
      tick: true,
    });
  });
  if (id === 'scanner') {
    const lh = f.page.pen.lineHeight(body);
    f.need(lh + 2);
    const y = Math.max(f.y + 2, contentBottom(f.g) - lh);
    f.page.text(PACK_COPY.aim, f.g.x, y, body);
    f.page.text(PACK_COPY.noCode, f.g.x + f.g.w / 2, y, body);
  }
}
