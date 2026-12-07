import { z } from 'zod';

/**
 * The codes a door accepts (LiveCode, TrueTag, Basic tag, QuadCode, PassPrint code). No strength order.
 * A pass's static scan code is not a kind: admitted on a pass without LiveCode, refused on a LiveCode pass.
 */
export const ACCEPTED_CODE_KINDS = ['live', 'secure-nfc', 'basic-nfc', 'typed', 'print'] as const;
export const AcceptedCodeKindSchema = z.enum(ACCEPTED_CODE_KINDS);
export type AcceptedCodeKind = z.infer<typeof AcceptedCodeKindSchema>;

/** A field a write refuses with `message` until it is stored; any value but absent fails. */
export const refusedField = (message: string) =>
  z
    .unknown()
    .refine((v) => v === undefined, message)
    .optional()
    .meta({ deprecated: true, description: message });

/** A layer's set; absent inherits. Never empty. */
export const AcceptedCodesSchema = z
  .array(AcceptedCodeKindSchema)
  .min(1, 'Pick at least one code.')
  .max(ACCEPTED_CODE_KINDS.length)
  .refine((k) => new Set(k).size === k.length, 'Each code once.');
export type AcceptedCodes = z.infer<typeof AcceptedCodesSchema>;

/** The copy-proof kinds: what an override with `scan.overrideFactor: dynamic` needs. */
export const DYNAMIC_KINDS = ['live', 'secure-nfc'] as const satisfies readonly AcceptedCodeKind[];

/** What a read was: an accepted kind, or a pass's static scan code (never a set member). */
export const PRESENTED_CODES = [...ACCEPTED_CODE_KINDS, 'static'] as const;
export const PresentedCodeSchema = z.enum(PRESENTED_CODES);
export type PresentedCode = z.infer<typeof PresentedCodeSchema>;

/**
 * The LiveCode fact on an outcome, present only when the pass has LiveCode. `verified`: the door checked the
 * LiveCode; `unverified`: read offline; `other`: admitted by another accepted kind.
 */
export const LiveCodeOutcomeSchema = z.enum(['verified', 'unverified', 'other']);
export type LiveCodeOutcome = z.infer<typeof LiveCodeOutcomeSchema>;

/** Which layer won each side; both null when the org default applied. */
export const AcceptedFromSchema = z.object({
  pass: z.enum(['pass', 'template']).nullable(),
  door: z.enum(['scanner', 'event']).nullable(),
});
export type AcceptedFrom = z.infer<typeof AcceptedFromSchema>;

/** The effective set at one door for one pass; `kinds` may be empty (every read refuses). */
export const AcceptedResultSchema = z.object({
  kinds: z.array(AcceptedCodeKindSchema).max(ACCEPTED_CODE_KINDS.length),
  from: AcceptedFromSchema,
});
export type AcceptedResult = z.infer<typeof AcceptedResultSchema>;

/** Offline roster entries: the kinds under which this entry refuses on this device. Absent: all accepted. */
export const RosterRefuseSchema = z.array(AcceptedCodeKindSchema).max(ACCEPTED_CODE_KINDS.length);

const setOrAll = (v: unknown): ReadonlySet<string> | null => {
  if (v === undefined || v === null) return new Set(ACCEPTED_CODE_KINDS);
  const parsed = AcceptedCodesSchema.safeParse(v);
  return parsed.success ? new Set(parsed.data) : null;
};
/**
 * `scan.acceptedCodes` step-up comparator (D8): true when `to` accepts a kind `from` did not. Unset is all
 * five. Removing a kind needs none; a value that does not parse counts as a change that needs one.
 */
export function addsAcceptedKind(from: unknown, to: unknown): boolean {
  const a = setOrAll(from);
  const b = setOrAll(to);
  if (a === null || b === null) return true;
  for (const k of b) if (!a.has(k)) return true;
  return false;
}
