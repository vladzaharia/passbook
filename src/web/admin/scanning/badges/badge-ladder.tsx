import { ASSURANCE_LEVELS, type AssuranceLevel } from '@/shared/contracts/assurance.ts';
import { ASSURANCE_LEVEL_LABEL } from '@/shared/copy/scan-badges.ts';
import { LevelGlyph } from '@/web/ui/level-glyph.tsx';
import { BADGE_ADMIN_COPY as C } from './badge-copy.ts';

/** The four levels in a row: the one this person signs in at is ringed, approve's minimum underlined. */
export function BadgeLadder({
  level,
  approve,
}: {
  level: AssuranceLevel;
  approve: AssuranceLevel;
}) {
  return (
    <div
      className="wl-bladder"
      role="img"
      aria-label={C.ladderLabel(ASSURANCE_LEVEL_LABEL[level], ASSURANCE_LEVEL_LABEL[approve])}
    >
      {ASSURANCE_LEVELS.map((l) => (
        <span
          key={l}
          aria-current={l === level ? 'true' : undefined}
          data-need={l === approve || undefined}
        >
          <LevelGlyph bare level={l} />
          {ASSURANCE_LEVEL_LABEL[l]}
        </span>
      ))}
    </div>
  );
}
