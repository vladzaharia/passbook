import { ACCEPTED_CODE_KINDS, type AcceptedCodes } from './contracts/accepted-codes.ts';
import type { ScannerSettings } from './contracts/scan.ts';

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

/** Remove in LC1: a stored `tags.level` keeps its effect as a tier in the check-in accepted codes. */
export function withLegacyLevel(settings: ScannerSettings, storedJson: string): ScannerSettings {
  const level = (JSON.parse(storedJson) as { tags?: { level?: unknown } } | null)?.tags?.level;
  const acceptedCodes = withLegacyTagTier(settings.checkIn?.acceptedCodes, level);
  return acceptedCodes === settings.checkIn?.acceptedCodes
    ? settings
    : { ...settings, checkIn: { ...settings.checkIn, acceptedCodes } };
}
