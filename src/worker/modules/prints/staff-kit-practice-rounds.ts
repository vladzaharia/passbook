import type { TrainingRole } from '../../../shared/contracts/scan-practice.ts';
import { SCAN_REASON_VARIANTS, TYPED_NUMBER_FLAG } from '../../../shared/copy/scan.ts';
import { ROUND_COPY } from '../../../shared/copy/scan-practice.ts';
import { SCANNER_STEP_COPY, type StepCopy } from '../../../shared/copy/scan-practice-steps.ts';
import { OTHER_STEP_COPY } from '../../../shared/copy/scan-practice-steps-b.ts';
import { PERSONAS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import type { PracticeStepDef } from '../../../shared/staff-training/round-types.ts';
import { ROUNDS, scannerRoundSteps } from '../../../shared/staff-training/rounds.ts';
import type { VerdictRef } from '../../../shared/staff-training/rule.ts';
import { PACK_COPY, type TagWords, verdictWords } from './staff-kit-practice-copy.ts';
import { codeDrawing } from './staff-kit-practice-flow.ts';
import type { PracticeInput } from './staff-kit-practice-input.ts';
import type { RowCode } from './staff-kit-practice-row.ts';

export const TEXT = { ...SCANNER_STEP_COPY, ...OTHER_STEP_COPY } as Record<string, StepCopy>;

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

export function personaCode(input: PracticeInput, id: PersonaId): RowCode | null {
  if (id === 'morgan') return null;
  const text = id === 'p4' ? input.codes.notFound : input.codes.byPersona[id];
  return text ? { drawing: codeDrawing(text), label: personaLabel(id) } : null;
}

export const stepsOf = (id: RoundId, input: PracticeInput): readonly PracticeStepDef[] =>
  id === 'scanner' ? scannerRoundSteps(input.door.modules) : ROUNDS[id];

/** The rounds whose role is on, in print order. */
export const roundsOn = (input: PracticeInput): RoundId[] =>
  (['scanner', 'desk', 'approval', 'kiosk'] as const).filter(
    (r) => input.door.setup.roles.includes(ROLE_OF[r]) && (r !== 'kiosk' || input.lobby),
  );

export const roundName = (id: RoundId): string =>
  id === 'kiosk' ? PACK_COPY.lobby : ROUND_COPY[id].name;

/** A typed number reads Typed number, Check ID. The app picks that line from the flag. */
export function stepWords(id: string, v: VerdictRef, template: string): TagWords {
  if (id === 'scanner.wont_scan')
    return {
      ...verdictWords(v, { template }),
      head: TYPED_NUMBER_FLAG,
      sub: SCAN_REASON_VARIANTS.check_required.typedNumber,
    };
  return verdictWords(v, { template });
}

/** "Track ticked." is a UI state, not print copy. */
export const happenedOf = (id: string, text: string): string =>
  id === 'kiosk.recover' ? PACK_COPY.lostTablet : text;
