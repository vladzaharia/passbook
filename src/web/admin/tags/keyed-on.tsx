import { Link } from '@tanstack/react-router';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Tag } from '@/shared/contracts/nfc-tags.ts';
import { KEY_UI_COPY as C } from '@/shared/copy/tag-keying-ui.ts';
import { formatCount } from '@/web/lib/format.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { ConfirmDialog } from '@/web/ui/alert-dialog.tsx';
import { Button, ProgressBar, toast } from '@/web/ui/index.ts';
import { retireKeyedConfirm } from './confirms.ts';
import { RetireStoppedError, useKeyedCount, useRetireKeyed } from './key-api.ts';
import { fill } from './words.ts';

/** The "Keyed on" cell: the device (or station, supplier) that keyed the tag. */
export function keyedOnText(tag: Pick<Tag, 'keyedBy'>): string | null {
  const by = tag.keyedBy;
  if (!by) return null;
  if (by.via === 'device') return fill(C.keyedVia.device, { name: by.scannerName ?? 'Device' });
  return C.keyedVia[by.via];
}

/** How many tags a device keyed, in words ("12 tags", "100+ tags"). */
export function keyedCountText(count: { n: number; more: boolean }): string {
  if (count.more) return fill(C.keyedMore, { n: formatCount(count.n) });
  return count.n === 1 ? C.keyedHereOne : fill(C.keyedHere, { n: formatCount(count.n) });
}

/** "N tags keyed on this device" with a link to that device's tags; nothing when there are none. */
export function KeyedNote({ deviceId, orgId: given }: { deviceId: string; orgId?: string }) {
  const scoped = useOrgScope().orgId;
  const orgId = given ?? scoped;
  const count = useKeyedCount(orgId ?? '', orgId ? deviceId : undefined);
  if (!count.data || count.data.n === 0) return null;
  return (
    <span className="mt-2 block text-fg-strong" data-testid="keyed-note">
      {keyedCountText(count.data)}{' '}
      <Link
        to="/admin/scanning"
        search={{ tab: 'tags', tagKeyedBy: deviceId }}
        className="cursor-pointer text-accent underline underline-offset-2"
      >
        {C.viewKeyed}
      </Link>
    </span>
  );
}

/** Retires every tag a device keyed, in as many calls as it takes, with progress. */
export function RetireKeyedButton({
  orgId,
  deviceId,
  name,
}: {
  orgId: string;
  deviceId: string;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const count = useKeyedCount(orgId, deviceId);
  const retire = useRetireKeyed(orgId);
  const total = count.data?.n ?? 0;
  const copy = retireKeyedConfirm(
    name,
    count.data
      ? count.data.more
        ? `${formatCount(count.data.n)}+`
        : formatCount(count.data.n)
      : '',
  );
  if (count.data && total === 0) return null;
  return (
    <>
      <Button variant="outline" iconStart={<Trash2 aria-hidden />} onClick={() => setOpen(true)}>
        {C.retire}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setProgress(undefined);
        }}
        title={copy.title}
        confirmLabel={copy.confirmLabel}
        destructive
        description={
          <>
            {copy.description}
            {progress ? (
              <span className="mt-3 block">
                <ProgressBar
                  label={C.retire}
                  value={progress.done}
                  max={progress.total}
                  valueText={fill(C.retiring, {
                    done: formatCount(progress.done),
                    total: formatCount(progress.total),
                  })}
                />
                <span className="mt-1 block text-xs text-fg-muted">
                  {fill(C.retiring, {
                    done: formatCount(progress.done),
                    total: formatCount(progress.total),
                  })}
                </span>
              </span>
            ) : null}
          </>
        }
        onConfirm={async () => {
          const first = total;
          try {
            const done = await retire.mutateAsync({
              keyedBy: deviceId,
              onProgress: (d, remaining) => setProgress({ done: d, total: d + remaining || first }),
            });
            toast.success(fill(C.retired, { n: formatCount(done) }));
          } catch (cause) {
            if (cause instanceof RetireStoppedError && cause.done > 0) {
              toast.success(fill(C.retiredSome, { n: formatCount(cause.done) }));
            }
            throw cause;
          }
        }}
      />
    </>
  );
}
