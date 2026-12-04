import { PAPER_SPECS, type PaperSize } from '@/passkit/template/paper-sizes.ts';
import { PRINT_DESIGNER_COPY as DESIGNER } from '@/shared/copy/print-designer.ts';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { StateView } from '../../../ui/state-view.tsx';

/** A design's failed load, with its retry. Loaded on demand: the happy path never needs it. */
export function DesignFailed({ retry }: { retry: () => void }) {
  return (
    <StateView size="inline" state="failed" alert title={DESIGNER.loadFailed} onRetry={retry} />
  );
}

/** The stage's box while its design loads or failed: the paper's own shape, so nothing jumps. */
export function DesignPending({
  size,
  failed,
  loading,
  retry,
}: {
  size: PaperSize;
  failed: boolean;
  loading: boolean;
  retry: () => void;
}) {
  const spec = PAPER_SPECS[size];
  const ratio = spec.widthMm / spec.heightMm;
  return (
    <div
      className="pds-scene mx-auto"
      data-testid="print-scene-pending"
      style={{ aspectRatio: `${ratio}`, maxWidth: `calc((100dvh - 16rem) * ${ratio})` }}
    >
      {failed ? (
        <DesignFailed retry={retry} />
      ) : loading ? (
        <div role="status" data-loading="content" className="size-full">
          <span className="sr-only">{DESIGNER.why.designLoading}</span>
          <Skeleton className="size-full" />
        </div>
      ) : null}
    </div>
  );
}
