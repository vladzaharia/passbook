import { Fragment } from 'react';
import {
  type AssuranceLevel,
  type BadgeFactor,
  levelOf,
  meets,
} from '@/shared/contracts/assurance.ts';
import { CredentialChip, type CredentialChipKind } from '@/web/ui/credential-chip.tsx';
import { SCAN_SETTINGS_COPY as C } from './scan-settings-copy.ts';

/** Strongest first, so what qualifies leads and what does not trails. */
const BADGES: readonly BadgeFactor[] = ['rolling', 'secure-nfc', 'static', 'printed', 'basic-nfc'];

export interface LevelChipSet {
  /** Each entry qualifies on its own; a pair is a badge followed by a personal PIN. */
  qualify: CredentialChipKind[][];
  /** Credentials on their own that fall short of the level. */
  struck: CredentialChipKind[];
}

/**
 * The credentials that meet `level`, read from `levelOf` so the chips never disagree with the server.
 * `staffPin` is false for door access, which takes badges only. A badge alone, then the staff PIN,
 * then a badge and personal PIN; top is Polaris ID. Struck chips are the ones below the level.
 */
export function levelChips(
  level: AssuranceLevel,
  { badgesEnabled, staffPin }: { badgesEnabled: boolean; staffPin: boolean },
): LevelChipSet {
  if (level === 'top') return { qualify: [['polaris']], struck: [] };
  // Badges off: sign-in and approval take the staff PIN alone.
  if (staffPin && !badgesEnabled) return { qualify: [['staff-pin']], struck: [] };
  const qualify: CredentialChipKind[][] = [];
  const struck: CredentialChipKind[] = [];
  const alone = (factor: BadgeFactor) =>
    meets(levelOf({ factor, pin: 'none', badgesEnabled }), level);
  const withPin = (factor: BadgeFactor) =>
    meets(levelOf({ factor, pin: 'personal', badgesEnabled }), level);
  // At High a lone credential never qualifies: the pairs say what does.
  const fallShort = (kind: CredentialChipKind) => {
    if (level !== 'high') struck.push(kind);
  };
  for (const factor of BADGES) {
    if (alone(factor)) qualify.push([factor]);
    else fallShort(factor);
  }
  if (staffPin) {
    if (meets(levelOf({ factor: 'staff-pin', pin: 'none', badgesEnabled }), level))
      qualify.push(['staff-pin']);
    else fallShort('staff-pin');
    for (const factor of BADGES)
      if (!alone(factor) && withPin(factor)) qualify.push([factor, 'pin']);
  }
  return { qualify, struck };
}

/** The chips under one level control: what qualifies, then what does not, struck out. */
export function LevelChips({ set }: { set: LevelChipSet }) {
  const pairs = set.qualify.some((group) => group.length > 1);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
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
      </ul>
      {set.struck.length > 0 ? (
        <ul aria-label={C.notEnough} className="flex flex-wrap items-center gap-1.5">
          {set.struck.map((kind) => (
            <li key={kind} className="contents">
              <CredentialChip compact struck kind={kind} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
