import { Fragment } from 'react';
import {
  type AssuranceLevel,
  BADGE_LEVEL,
  type BadgeFactor,
  meets,
  staffPinLevel,
} from '@/shared/contracts/assurance.ts';
import { CredentialChip, type CredentialChipKind } from '@/web/ui/credential-chip.tsx';
import { SCAN_SETTINGS_COPY as C } from './scan-settings-copy.ts';

/** Strongest first, so what qualifies leads and what does not trails. */
const BADGES: readonly BadgeFactor[] = ['rolling', 'secure-nfc', 'static', 'printed', 'basic-nfc'];

export interface LevelChipSet {
  /** Each entry qualifies on its own; a pair is a badge followed by a personal PIN. */
  qualify: CredentialChipKind[][];
  struck: CredentialChipKind[];
}

/**
 * The credentials that meet `level`. `staffPin` is false for door access, which takes badges only.
 * High is a badge followed by a personal PIN (or the staff PIN while badges are off); top is Polaris ID.
 */
export function levelChips(
  level: AssuranceLevel,
  { badgesEnabled, staffPin }: { badgesEnabled: boolean; staffPin: boolean },
): LevelChipSet {
  if (level === 'top') return { qualify: [['polaris']], struck: [] };
  const pinLevel = staffPinLevel(badgesEnabled);
  if (level === 'high')
    return {
      qualify: [
        ['rolling', 'pin'],
        ['secure-nfc', 'pin'],
        ...(staffPin && meets(pinLevel, 'high') ? [['staff-pin' as const]] : []),
      ],
      struck: [],
    };
  const singles: { kind: CredentialChipKind; level: AssuranceLevel }[] = [
    ...BADGES.map((kind) => ({ kind, level: BADGE_LEVEL[kind] })),
    ...(staffPin ? [{ kind: 'staff-pin' as const, level: pinLevel }] : []),
  ];
  return {
    qualify: singles.filter((s) => meets(s.level, level)).map((s) => [s.kind]),
    struck: singles.filter((s) => !meets(s.level, level)).map((s) => s.kind),
  };
}

/** The chips under one level control: what qualifies, then what does not, struck out. */
export function LevelChips({ set }: { set: LevelChipSet }) {
  const pairs = set.qualify.some((group) => group.length > 1);
  return (
    <ul aria-label={C.qualifies} className="flex flex-wrap items-center gap-1.5">
      {set.qualify.map((group, i) => (
        <Fragment key={group.join('+')}>
          {pairs && i > 0 ? (
            <li aria-hidden className="text-fg-muted text-sm">
              {C.or}
            </li>
          ) : null}
          {group.map((kind) => (
            <li key={kind} className="contents">
              <CredentialChip compact kind={kind} />
            </li>
          ))}
        </Fragment>
      ))}
      {set.struck.map((kind) => (
        <li key={kind} className="contents">
          <CredentialChip compact struck kind={kind} />
        </li>
      ))}
    </ul>
  );
}
