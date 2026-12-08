import type { TrainingRole } from '../../../shared/contracts/scan-practice.ts';
import { SCAN_REASON_VARIANTS, TYPED_NUMBER_FLAG } from '../../../shared/copy/scan.ts';
import { PERSONA_COPY, ROUND_COPY } from '../../../shared/copy/scan-practice.ts';
import { SCANNER_STEP_COPY, type StepCopy } from '../../../shared/copy/scan-practice-steps.ts';
import { OTHER_STEP_COPY } from '../../../shared/copy/scan-practice-steps-b.ts';
import { PERSONAS, type PersonaId } from '../../../shared/staff-training/personas.ts';
import type { PracticeStepDef } from '../../../shared/staff-training/round-types.ts';
import { ROUNDS, scannerRoundSteps } from '../../../shared/staff-training/rounds.ts';
import { type ApprovalMode, approvalRoundSteps } from '../../../shared/staff-training/rounds-b.ts';
import type { VerdictRef } from '../../../shared/staff-training/rule.ts';
import { ConflictError } from '../../platform/errors.ts';
import { PACK_COPY, type TagWords, verdictWords } from './staff-kit-practice-copy.ts';
import { unreadable } from './staff-kit-practice-damage.ts';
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

/** The name printed beside a code: "Taylor", "Not a pass", "Park family". */
export const personaName = (id: PersonaId): string => PERSONA_COPY[id].replace(/ Practice$/, '');

/** The key chip of a persona with a code of its own ("P1"); a persona with none has no key. */
export function personaKey(id: PersonaId): string {
  const key = PERSONAS[id].label;
  if (!key) throw new ConflictError(`Practice persona ${id} has no code.`);
  return key;
}

/** "P1 · Taylor": the label under a code. */
export const personaLabel = (id: PersonaId): string => `${personaKey(id)} · ${personaName(id)}`;

/** The persona whose code is printed damaged: the step types the pass code printed under it. */
export const DAMAGED: PersonaId = 'p7';

/** The code a persona's step scans, or null when the persona has none (Drew, Morgan, Sam). */
export function personaCode(input: PracticeInput, id: PersonaId): RowCode | null {
  if (!PERSONAS[id].label) return null;
  const text = id === 'p4' ? input.codes.notFound : input.codes.byPersona[id];
  if (!text) return null;
  if (id !== DAMAGED) return { drawing: codeDrawing(text), label: personaLabel(id) };
  return { drawing: unreadable(codeDrawing(text)), label: personaLabel(id), caption: text };
}

/** The mode the approval round rehearses: BadgeIn when the door has it, else PIN, else Remote. */
export const approvalModeOf = (g: PracticeInput['door']['greenlight']): ApprovalMode =>
  g?.includes('badge') ? 'badge' : g?.includes('pin') || !g?.length ? 'pin' : 'remote';

export function stepsOf(id: RoundId, input: PracticeInput): readonly PracticeStepDef[] {
  if (id === 'scanner') return scannerRoundSteps(input.door.modules);
  if (id === 'approval')
    return approvalRoundSteps(input.approvalMode ?? approvalModeOf(input.door.greenlight));
  return ROUNDS[id];
}

/** The rounds whose role is on, in print order. */
export const roundsOn = (input: PracticeInput): RoundId[] =>
  (['scanner', 'desk', 'approval', 'kiosk'] as const).filter(
    (r) => input.door.setup.roles.includes(ROLE_OF[r]) && (r !== 'kiosk' || input.lobby),
  );

export const roundName = (id: RoundId): string =>
  id === 'kiosk' ? PACK_COPY.lobby : ROUND_COPY[id].name;

/** A typed number reads Typed number, Check ID. The app picks that line from the flag. */
export function stepWords(
  id: string,
  v: VerdictRef,
  template: string,
  opens?: { day: string; time: string },
): TagWords {
  if (id === 'scanner.wont_scan')
    return {
      ...verdictWords(v, { template }),
      head: TYPED_NUMBER_FLAG,
      sub: SCAN_REASON_VARIANTS.check_required.typedNumber,
    };
  const early = 'reason' in v && v.reason === 'not_yet_valid';
  return verdictWords(v, { template, ...(early ? opens : {}) });
}

/** "Track ticked." is a UI state, not print copy. */
export const happenedOf = (id: string, text: string): string =>
  id === 'kiosk.recover' ? PACK_COPY.lostTablet : text;
