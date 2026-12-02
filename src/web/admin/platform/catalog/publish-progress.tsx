import type { CatalogPublishStatus } from '@/shared/contracts/catalog-publish.ts';
import { Dialog, DialogContent, QueryFailed, Skeleton } from '@/web/ui/index.ts';
import { OperationProgress } from '@/web/ui/operation/index.ts';
import { publishOperation } from './publish-queries.ts';

/** The run: progress until it is done, failed or the status read gave up. */
export function PublishProgress({
  version,
  open,
  onClose,
  run,
  error,
  onReloadStatus,
  onRetry,
  retrying,
  locked,
}: {
  version: number;
  open: boolean;
  onClose: () => void;
  run: CatalogPublishStatus | undefined;
  error: unknown;
  onReloadStatus: () => Promise<unknown>;
  onRetry: () => void;
  retrying: boolean;
  /** The run is going: Esc and outside clicks do nothing. */
  locked: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => (o || locked ? undefined : onClose())}>
      <DialogContent title={`Publish version ${version}`} footer={null}>
        {run ? (
          <div className="flex flex-col gap-3">
            {error ? (
              <QueryFailed error={error} subject="the progress" onRetry={onReloadStatus} compact />
            ) : null}
            <OperationProgress
              operation={publishOperation(run)}
              onRetry={onRetry}
              retrying={retrying}
              onClose={onClose}
            />
          </div>
        ) : error ? (
          <QueryFailed error={error} subject="the publish" onRetry={onReloadStatus} compact />
        ) : (
          <Skeleton className="h-24" />
        )}
      </DialogContent>
    </Dialog>
  );
}
