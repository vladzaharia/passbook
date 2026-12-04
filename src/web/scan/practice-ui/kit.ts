import type { PersonaId } from '../../../shared/staff-training/personas.ts';

/**
 * The practice kit of this scanner's Test mirror: the code each persona carries and its page in the
 * practice pack. The kit server (SK2) fills it; until then the scanner has none and no code is practice.
 */
export interface PracticeKit {
  codes: Partial<Record<PersonaId, string>>;
  pages?: Partial<Record<PersonaId, number>>;
}

export const kitHas = (kit: PracticeKit | null, code: string): boolean =>
  Boolean(kit) && Object.values(kit?.codes ?? {}).includes(code);
