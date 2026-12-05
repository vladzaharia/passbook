import type { TrainingPresetId } from '../../../shared/contracts/scan-practice-ids.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';

/**
 * The practice kit of this scanner's Test mirror: the code each persona carries and its page in the
 * practice pack. The kit server (SK2) fills it; until then the scanner has none and no code is practice.
 */
export interface PracticeKit {
  codes: Partial<Record<PersonaId, string>>;
  pages?: Partial<Record<PersonaId, number>>;
  preset?: TrainingPresetId;
}

/** The org's training preset when the kit knows it; the generic one until then. */
export const presetOf = (kit: PracticeKit | null): TrainingPresetId => kit?.preset ?? 'custom';

export const kitHas = (kit: PracticeKit | null, code: string): boolean =>
  Boolean(kit) && Object.values(kit?.codes ?? {}).includes(code);
