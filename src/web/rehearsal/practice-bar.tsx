import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { BRAND as REHEARSAL } from '../../generated/brand-marks/rehearsal.ts';
import { practiceCount, REHEARSAL_PAGE } from '../../shared/copy/rehearsal-surfaces.ts';
import { discardPracticeConfirm } from '../lib/confirms.ts';
import { ConfirmDialog } from '../ui/alert-dialog.tsx';
import { BrandMark } from '../ui/brand-mark.tsx';
import { Button } from '../ui/button.tsx';
import { toast } from '../ui/toaster.tsx';
import { Tooltip } from '../ui/tooltip.tsx';

/** "Practice · N" with Discard all: shown only while the person has practice items. */
export function PracticeBar({
  count,
  onDiscard,
}: {
  count: number;
  /** Resolves with how many could not be discarded. */
  onDiscard: () => Promise<number>;
}) {
  const [open, setOpen] = useState(false);
  if (count === 0) return null;
  const copy = discardPracticeConfirm(count);
  return (
    <div data-rehearsal className="flex min-h-11 items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <Tooltip content={REHEARSAL.name} plainTitle>
          <span className="inline-flex">
            <BrandMark brand={REHEARSAL} size={16} label={REHEARSAL.name} />
          </span>
        </Tooltip>
        <h2 className="m-0 text-sm font-semibold text-fg-strong tabular-nums">
          {practiceCount(count)}
        </h2>
      </div>
      <Button
        variant="outline"
        size="sm"
        iconStart={<Trash2 aria-hidden />}
        onClick={() => setOpen(true)}
      >
        {REHEARSAL_PAGE.discardAll}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={copy.title}
        description={copy.description}
        confirmLabel={copy.confirmLabel}
        destructive
        onConfirm={async () => {
          const failed = await onDiscard();
          if (failed > 0) toast.error(new Error('discard'), REHEARSAL_PAGE.discardFailed);
          else toast.success(REHEARSAL_PAGE.discarded);
        }}
      />
    </div>
  );
}
