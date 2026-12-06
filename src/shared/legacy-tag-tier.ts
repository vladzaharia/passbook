import { ACCEPTED_CODE_KINDS, type AcceptedCodes } from './contracts/accepted-codes.ts';

/**
 * Remove in LC1. Stored rows may still carry a scanner's `tags.level` or a template's `scan.tags.min`; writes
 * refuse them now. `off` takes no tag, `secure` no Basic tag: the same set, one to one, in the accepted codes.
 */
export function withLegacyTagTier(
  kinds: AcceptedCodes | undefined,
  legacy: unknown,
): AcceptedCodes | undefined {
  if (legacy !== 'off' && legacy !== 'secure') return kinds;
  const dropped: string[] = legacy === 'off' ? ['basic-nfc', 'secure-nfc'] : ['basic-nfc'];
  return (kinds ?? ACCEPTED_CODE_KINDS).filter((k) => !dropped.includes(k));
}
