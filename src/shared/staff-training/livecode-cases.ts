import type { LiveCodeOutcome, PresentedCode } from '../contracts/accepted-codes.ts';
import type { ScanReason } from '../contracts/scan-reasons.ts';

/** The LiveCode practice personas: static codes with a verdict the practice path forces on the Test mirror. */
export const LIVECODE_PERSONA_IDS = ['lc_verified', 'lc_old', 'lc_static', 'lc_kind'] as const;
export type LiveCodePersonaId = (typeof LIVECODE_PERSONA_IDS)[number];

export interface LiveCodeCase {
  persona: LiveCodePersonaId;
  /** The refusal reason; null for the persona that admits. */
  reason: ScanReason | null;
  /** The LiveCode fact on the outcome; only the admitting persona carries one. */
  liveCode: LiveCodeOutcome | null;
  /** What the door read, for the refusal copy. */
  code: PresentedCode;
}

export const LIVECODE_CASES: readonly LiveCodeCase[] = [
  { persona: 'lc_verified', reason: null, liveCode: 'verified', code: 'live' },
  { persona: 'lc_old', reason: 'code_expired', liveCode: null, code: 'live' },
  { persona: 'lc_static', reason: 'rolling_static', liveCode: null, code: 'static' },
  { persona: 'lc_kind', reason: 'code_not_accepted', liveCode: null, code: 'print' },
];

export const LIVECODE_CASE_BY_PERSONA = Object.fromEntries(
  LIVECODE_CASES.map((c) => [c.persona, c]),
) as Record<LiveCodePersonaId, LiveCodeCase>;

export const isLiveCodePersona = (id: string): id is LiveCodePersonaId =>
  (LIVECODE_PERSONA_IDS as readonly string[]).includes(id);
