import { useState } from 'react';
import { BRAND as TAG } from '@/generated/brand-marks/tag.ts';
import { BRAND as TRUETAG } from '@/generated/brand-marks/truetag.ts';
import type { Tag } from '@/shared/contracts/nfc-tags.ts';
import { TAG_COPY } from '@/shared/copy/tags.ts';
import { BrandPill } from '@/web/ui/brand-mark.tsx';
import { FormField, Input } from '@/web/ui/index.ts';
import { EnrollArt } from './enroll-art.tsx';
import { TagCode } from './tag-code.tsx';
import { tagName, worksWithLabel } from './words.ts';

const BASIC_BRAND = { ...TAG, name: `${TAG_COPY.kind.basic} tag` };

/** TrueTag, or the copyable Basic tag: the brand pill with its words from TAG_COPY. */
export function KindPill({ assurance }: { assurance: Tag['assurance'] }) {
  return assurance === 'secure' ? (
    <BrandPill brand={{ ...TRUETAG, name: TAG_COPY.kind.secure }} size={24} />
  ) : (
    <span title={TAG_COPY.basicTip} aria-description={TAG_COPY.basicTip} className="inline-flex">
      <BrandPill brand={BASIC_BRAND} size={24} />
    </span>
  );
}

/** The result body, under the title Tag assigned: the card with its kind and what it works with, and an optional name. */
export function ResultFace({
  tag,
  hint,
  name,
  onName,
}: {
  /** Still loading: the enrollment's own hint shows meanwhile. */
  tag: Tag | undefined;
  hint: string;
  name: string;
  onName: (value: string) => void;
}) {
  const [touched, setTouched] = useState(false);
  const value = touched ? name : (tag?.label ?? '');
  return (
    <div className="wl-enroll-face flex flex-col gap-4">
      <EnrollArt stage="done" />
      <div className="flex flex-col items-center gap-2 text-center">
        <p className="flex flex-wrap items-center justify-center gap-2 text-sm text-fg">
          <span>{tag ? tagName(tag) : 'Tag'}</span>
          <TagCode hint={hint} className="text-fg-muted" />
          <KindPill assurance={tag?.assurance ?? 'basic'} />
        </p>
        {tag?.binding ? (
          <p className="text-sm text-fg-muted">{worksWithLabel(tag.binding)}</p>
        ) : null}
      </div>
      <FormField label="Name">
        {(p) => (
          <Input
            {...p}
            data-autofocus
            value={value}
            maxLength={40}
            onChange={(e) => {
              setTouched(true);
              onName(e.target.value);
            }}
          />
        )}
      </FormField>
    </div>
  );
}
