import type { TrainingPresetId } from '../../../shared/contracts/scan-practice-ids.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';

/**
 * The practice kit of this scanner's Test mirror: the code each persona carries and its page in the
 * practice pack. The kit server (SK2) fills it; until then the scanner has none and no code is practice.
 */
export interface PracticeKit {
  codes: Partial<Record<PersonaId, string>>;
  /** The pass id of each persona's kit pass: a record opened by hand carries the id, not the code. */
  passIds?: Partial<Record<PersonaId, string>>;
  pages?: Partial<Record<PersonaId, number>>;
  preset?: TrainingPresetId;
}

/** The org's training preset when the kit knows it; the generic one until then. */
export const presetOf = (kit: PracticeKit | null): TrainingPresetId => kit?.preset ?? 'custom';

/** The persona a code or pass id belongs to in this kit, or null when it is not a kit pass. */
export function personaOf(
  kit: PracticeKit | null,
  ref: string | null | undefined,
): PersonaId | null {
  if (!kit || !ref) return null;
  for (const [id, code] of Object.entries(kit.codes)) if (code === ref) return id as PersonaId;
  for (const [id, passId] of Object.entries(kit.passIds ?? {}))
    if (passId === ref) return id as PersonaId;
  return null;
}

export const kitHas = (kit: PracticeKit | null, ref: string): boolean =>
  personaOf(kit, ref) !== null;
