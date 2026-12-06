import type { TrainingPresetId } from '../../../shared/contracts/scan-practice-ids.ts';
import { practiceCodeDigest } from '../../../shared/contracts/scan-practice-kit.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';

/**
 * The practice kit of this scanner's Test mirror. Membership is by digest: the kit sync carries each
 * pass's `codeDigest` and the salt, never a code. `codes` is filled only by the No printout sheet,
 * from `GET /practice-kit/codes`, and held in memory until the round ends.
 */
export interface PracticeKit {
  /** The codes of the open No printout sheet; empty otherwise. Never persisted or logged. */
  codes: Partial<Record<PersonaId, string>>;
  /** `codeSalt` of the kit sync. */
  salt?: string;
  /** Persona by `codeDigest`: the passes this person may scan. */
  digests?: Record<string, PersonaId>;
  /** Scanned codes found to be kit passes, by `primeKit`. Kit codes only; every other read leaves no trace. */
  reads?: Map<string, PersonaId>;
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
  const read = kit.reads?.get(ref);
  if (read) return read;
  for (const [id, passId] of Object.entries(kit.passIds ?? {}))
    if (passId === ref) return id as PersonaId;
  return null;
}

/**
 * Digests a scanned code against the kit, so `personaOf` can answer for it. Awaited before the scan is
 * counted. A code that is no kit pass leaves nothing behind.
 */
export async function primeKit(kit: PracticeKit | null, code: string): Promise<void> {
  if (!kit?.salt || !kit.digests || !code || kit.reads?.has(code)) return;
  const persona = kit.digests[await practiceCodeDigest(kit.salt, code)];
  if (!persona) return;
  kit.reads ??= new Map();
  kit.reads.set(code, persona);
}

export const kitHas = (kit: PracticeKit | null, ref: string): boolean =>
  personaOf(kit, ref) !== null;
