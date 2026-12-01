import { PASS_SETUP_COPY } from '@/shared/copy/pass-setup.ts';
import { passbookCredit } from '@/shared/copy/passbook-credit.ts';
import { BrandMark } from '@/web/ui/layout/brand-mark.tsx';

type Level = 'full' | 'small' | 'none';

/** The footer choice and what it draws on a pass page: "Powered by", the mark and the name; the mark alone; nothing. */
export function MarkOption({ level }: { level: Level }) {
  const credit = passbookCredit(level);
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      {PASS_SETUP_COPY.brand.markOptions[level]}
      {credit ? (
        <span aria-hidden className="flex items-center gap-1 text-xs text-fg-muted">
          {credit.text || null}
          <BrandMark className="size-5" />
          {credit.label ? credit.name : null}
        </span>
      ) : null}
    </span>
  );
}
