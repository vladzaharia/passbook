import { PASS_SETUP_COPY } from '@/shared/copy/pass-setup.ts';
import { FOOTER_SAMPLE } from '@/shared/copy/plans.ts';
import { BrandMark } from '@/web/ui/layout/brand-mark.tsx';

type Level = 'full' | 'small' | 'none';

/** The footer choice and what it draws on a pass page: the text line, the mark alone, nothing. */
export function MarkOption({ level }: { level: Level }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      {PASS_SETUP_COPY.brand.markOptions[level]}
      {level === 'none' ? null : (
        <span aria-hidden className="flex items-center text-xs text-fg-muted">
          {level === 'full' ? FOOTER_SAMPLE.full : <BrandMark className="size-5" />}
        </span>
      )}
    </span>
  );
}
