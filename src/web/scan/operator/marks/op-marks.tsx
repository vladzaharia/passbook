import { Fragment, type ReactNode } from 'react';
import { BRAND as BADGEIN } from '@/generated/brand-marks/badgein.ts';
import { BRAND as GREENLIGHT } from '@/generated/brand-marks/greenlight.ts';
import { BRAND as LIVECODE } from '@/generated/brand-marks/livecode.ts';
import { BRAND as PASSPRINT } from '@/generated/brand-marks/passprint.ts';
import { BRAND as TAG } from '@/generated/brand-marks/tag.ts';
import { BRAND as TRUETAG } from '@/generated/brand-marks/truetag.ts';
import type { BrandMarkData } from '@/generated/brand-marks/types.ts';
import { ACCEPTED_CODE_LABEL } from '../../../../shared/copy/accepted-codes.ts';
import { BrandLockup, BrandMark } from '../../../ui/brand-mark.tsx';
import './op-marks.css';

/** Marks are 16 px mono in muted ink; the lockup is the Greenlight's. Static: no motion chunk on /scan. */
export const OP_MARK_SIZE = 16;

/** The words an Operator line can carry, each with the brand whose mark sits before it. A Basic tag uses the Tag mark. */
const NAMED: { word: string; brand: BrandMarkData }[] = [
  { word: LIVECODE.name, brand: LIVECODE },
  { word: TRUETAG.name, brand: TRUETAG },
  { word: ACCEPTED_CODE_LABEL['basic-nfc'], brand: TAG },
  { word: PASSPRINT.name, brand: PASSPRINT },
  { word: BADGEIN.name, brand: BADGEIN },
  { word: GREENLIGHT.name, brand: GREENLIGHT },
];

const WORDS = new RegExp(`(${NAMED.map((n) => n.word).join('|')})`, 'g');

/** One feature's mark beside its name, mono and muted. */
export function OpMark({ brand, label }: { brand: BrandMarkData; label?: string }) {
  return (
    <BrandMark
      brand={brand}
      size={OP_MARK_SIZE}
      mono
      className="op-mark"
      {...(label ? { label } : {})}
    />
  );
}

/** The Greenlight lockup, which stands in for the word itself. */
export function OpGreenlight() {
  return <BrandLockup brand={GREENLIGHT} size={20} mono className="op-greenlight" />;
}

/** Whether a line names a feature that carries a mark. */
export function hasFeatureName(text: string | null | undefined): boolean {
  return Boolean(text) && new RegExp(WORDS.source).test(text as string);
}

/** A line with each feature name given its mark; Greenlight becomes its lockup. */
export function MarkedText({ text }: { text: string }): ReactNode {
  return text.split(WORDS).map((part, i) => {
    const hit = NAMED.find((n) => n.word === part);
    // `split` with one group alternates text and matches, so the key is the position.
    const key = `${i}:${part}`;
    if (!hit) return <Fragment key={key}>{part}</Fragment>;
    if (hit.brand === GREENLIGHT) return <OpGreenlight key={key} />;
    return (
      <span key={key} className="op-marked">
        <OpMark brand={hit.brand} />
        {part}
      </span>
    );
  });
}

/** BadgeIn's mark on a staff row, named for assistive tech. */
export function OpBadgeIn() {
  return <OpMark brand={BADGEIN} label={BADGEIN.name} />;
}
