import { Link } from '@tanstack/react-router';
import type { CatalogPublishStatus } from '@/shared/contracts/catalog-publish.ts';
import { pluralize } from '@/web/lib/format.ts';
import {
  Dialog,
  DialogContent,
  QueryFailed,
  ResultDialogContent,
  Skeleton,
  StepList,
} from '@/web/ui/index.ts';
import { OperationProgress } from '@/web/ui/operation/index.ts';
import { stepItems } from '@/web/ui/operation/steps.ts';
import { publishOperation } from './publish-queries.ts';

const NEXT = [
  { title: 'Pricing updates', line: 'The marketing page shows the new prices.' },
  { title: 'Quotes use it', line: 'New quotes use this version.' },
] as const;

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
  const done = run?.status === 'done';
  return (
    <Dialog open={open} onOpenChange={(o) => (o || locked || done ? undefined : onClose())}>
      {run?.status === 'done' ? (
        <ResultDialogContent
          result={{
            title: 'Catalog published',
            line: `${pluralize(run.orgsMoved, 'organization')} moved · ${pluralize(run.notices, 'notice')}`,
            next: NEXT,
            onDone: onClose,
            body: (
              <div className="flex flex-col gap-3">
                <StepList
                  label="Publish steps"
                  items={stepItems(publishOperation(run), run.finishedAt ?? run.startedAt)}
                  size="sm"
                />
                <Link
                  to="/admin/platform/catalog"
                  onClick={onClose}
                  className="text-sm font-medium text-accent hover:underline"
                >
                  View catalog →
                </Link>
              </div>
            ),
          }}
        />
      ) : (
        <DialogContent title={`Publish version ${version}`} footer={null}>
          {run ? (
            <div className="flex flex-col gap-3">
              {error ? (
                <QueryFailed
                  error={error}
                  subject="the progress"
                  onRetry={onReloadStatus}
                  compact
                />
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
      )}
    </Dialog>
  );
}
