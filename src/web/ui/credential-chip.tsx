import { Grid3x3, KeyRound, Nfc, Printer, QrCode, ShieldCheck, WifiOff } from 'lucide-react';
import type { ComponentType } from 'react';
import type { AssuranceFactor, ScanCredential } from '../../shared/contracts/assurance.ts';
import { CREDENTIAL_CHIP_LABEL } from '../../shared/copy/scan-badges.ts';
import { cn } from '../lib/cn.ts';
import { LiveCodeMark } from './live-code-mark.tsx';
import './credential-chip.css';

export type CredentialChipKind = AssuranceFactor | 'pin' | 'notVerified';
export type CredentialTone = 'teal' | 'neutral' | 'violet' | 'gold';
type ChipIcon = ComponentType<{ 'aria-hidden'?: boolean }>;

/** LiveCode's own mark at chip size: the plain mark, which is the Tick at 16 px and under. */
const CHIP_MARK_SIZE = 14;
const LiveCodeChipIcon: ChipIcon = () => (
  <LiveCodeMark size={CHIP_MARK_SIZE} tone="mono" decorative />
);

/** Dynamic credentials are teal, a held secret violet, an unchecked read gold; the rest neutral. */
export const CREDENTIAL_CHIP: Record<CredentialChipKind, { tone: CredentialTone; icon: ChipIcon }> =
  {
    rolling: { tone: 'teal', icon: LiveCodeChipIcon },
    'secure-nfc': { tone: 'teal', icon: Nfc },
    static: { tone: 'neutral', icon: QrCode },
    printed: { tone: 'neutral', icon: Printer },
    'basic-nfc': { tone: 'neutral', icon: Nfc },
    'staff-pin': { tone: 'neutral', icon: Grid3x3 },
    polaris: { tone: 'violet', icon: ShieldCheck },
    pin: { tone: 'violet', icon: KeyRound },
    notVerified: { tone: 'gold', icon: WifiOff },
  };

/**
 * The chips a credential shows, in order: the factor, "+ PIN" for a personal PIN only, then "Not
 * verified" for a read nobody could check (an offline rolling read reads as Static, D14).
 */
export function credentialChips(
  credential: Pick<ScanCredential, 'factor' | 'pin'>,
  opts: { unverified?: boolean } = {},
): CredentialChipKind[] {
  const factor: AssuranceFactor =
    opts.unverified && credential.factor === 'rolling' ? 'static' : credential.factor;
  const kinds: CredentialChipKind[] = [factor];
  if (credential.pin === 'personal') kinds.push('pin');
  if (opts.unverified) kinds.push('notVerified');
  return kinds;
}

/** One credential pill. `compact` is the card and table size (24 px). */
export function CredentialChip({
  kind,
  compact = false,
  struck = false,
  className,
}: {
  kind: CredentialChipKind;
  compact?: boolean;
  /** Does not qualify: a muted chip with its label struck through. */
  struck?: boolean;
  className?: string;
}) {
  const { tone, icon: Icon } = CREDENTIAL_CHIP[kind];
  return (
    <span
      className={cn('wl-cred', className)}
      data-tone={struck ? 'neutral' : tone}
      data-struck={struck || undefined}
      data-compact={compact || undefined}
      data-testid={`cred-${kind}`}
    >
      <Icon aria-hidden />
      {CREDENTIAL_CHIP_LABEL[kind]}
    </span>
  );
}

/** A row of chips for one credential. */
export function CredentialChips({
  credential,
  unverified,
  compact,
  className,
}: {
  credential: Pick<ScanCredential, 'factor' | 'pin'>;
  unverified?: boolean;
  compact?: boolean;
  className?: string;
}) {
  return (
    <span className={cn('wl-creds', className)}>
      {credentialChips(credential, { unverified: unverified === true }).map((kind) => (
        <CredentialChip key={kind} kind={kind} compact={compact === true} />
      ))}
    </span>
  );
}
