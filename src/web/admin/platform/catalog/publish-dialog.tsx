import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { PublishCatalog } from '@/shared/contracts/catalog-publish.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { isStepUp } from '@/web/lib/step-up.ts';
import {
  Button,
  Dialog,
  DialogContent,
  FormField,
  NumberField,
  RadioGroup,
  Skeleton,
  toast,
} from '@/web/ui/index.ts';
import { OperationProgress } from '@/web/ui/operation/index.ts';
import type { MatrixPlan } from './matrix-model.ts';
import { PublishChanges } from './publish-changes.tsx';
import {
  isPublishRunning,
  publishOperation,
  usePublish,
  usePublishDiff,
  usePublishStatus,
} from './publish-queries.ts';
import { catalogKeys, isCatalogNotDraft, validateVersion } from './queries.ts';

const MOVE = [
  { value: 'none', label: 'Keep current prices' },
  { value: 'next_period', label: 'Move at next period' },
] as const;

const word = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Publish: what changes, how prices move, then the run until it is done. */
export function PublishDialog({
  version,
  plans,
  open,
  onOpenChange,
}: {
  version: number;
  plans: readonly MatrixPlan[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const client = useQueryClient();
  const [options, setOptions] = useState<{
    movePrices: PublishCatalog['movePrices'];
    noticeDays: number | null;
  }>({ movePrices: 'none', noticeDays: 30 });
  const noticeOk =
    options.noticeDays !== null &&
    Number.isInteger(options.noticeDays) &&
    options.noticeDays >= 0 &&
    options.noticeDays <= 365;
  const [started, setStarted] = useState(false);
  const [stale, setStale] = useState(false);
  const diff = usePublishDiff(version, open && !started);
  const validation = useQuery({
    queryKey: [...catalogKeys.validate(version), 'publish'],
    queryFn: () => validateVersion(version),
    enabled: open && !started,
    gcTime: 0,
  });
  const publish = usePublish(version);
  const status = usePublishStatus(version, started);
  const run = status.data;
  const errors = validation.data?.violations.filter((v) => v.severity === 'error') ?? [];
  const changes = diff.data?.changes ?? [];
  const ready = !!diff.data && !!validation.data && errors.length === 0 && !stale && noticeOk;

  const start = () =>
    publish.mutate(
      { movePrices: options.movePrices, noticeDays: options.noticeDays ?? 30 },
      {
        onSuccess: () => setStarted(true),
        onError: (cause) => {
          if (isPublishRunning(cause)) setStarted(true);
          else if (isCatalogNotDraft(cause) || (isApiError(cause) && cause.isConflict))
            setStale(true);
          else if (!isStepUp(cause)) toast.error(cause, 'Could not publish');
        },
      },
    );
  const settle = () => void client.invalidateQueries({ queryKey: catalogKeys.all });
  const close = (next: boolean) => {
    if (!next && run?.status === 'done') settle();
    if (!next) setStarted(false);
    onOpenChange(next);
  };
  const reload = () => {
    settle();
    setStale(false);
    close(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (run?.status === 'running' ? undefined : close(o))}>
      <DialogContent
        title={started ? `Publish version ${version}` : 'Publish'}
        footer={
          started ? null : stale ? (
            <>
              <Button variant="outline" onClick={() => close(false)}>
                Back
              </Button>
              <Button onClick={reload}>Reload</Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => close(false)}>
                Back
              </Button>
              <Button loading={publish.isPending} disabled={!ready} onClick={start}>
                Publish
              </Button>
            </>
          )
        }
      >
        {started ? (
          run ? (
            <OperationProgress
              operation={publishOperation(run)}
              onRetry={() => start()}
              retrying={publish.isPending}
              onClose={() => close(false)}
            />
          ) : (
            <Skeleton className="h-24" />
          )
        ) : (
          <div className="flex flex-col gap-4">
            {stale ? (
              <p role="alert" className="text-sm text-danger">
                This draft changed elsewhere. Reload to continue.
              </p>
            ) : null}
            {errors.length > 0 ? (
              <ul role="alert" className="flex flex-col gap-1 text-sm text-danger">
                {errors.map((v) => (
                  <li key={`${v.rule}:${v.message}`}>{v.message}</li>
                ))}
              </ul>
            ) : null}
            {diff.isError ? (
              <p role="alert" className="text-sm text-danger">
                Could not load the changes.
              </p>
            ) : diff.data ? (
              <>
                <p className="text-sm text-fg-strong">{word(changes.length, 'change')}</p>
                <PublishChanges changes={changes} plans={plans} />
              </>
            ) : (
              <Skeleton className="h-24" />
            )}
            <RadioGroup
              legend="Prices"
              options={MOVE}
              value={options.movePrices}
              onValueChange={(v) =>
                setOptions((o) => ({ ...o, movePrices: v as PublishCatalog['movePrices'] }))
              }
            />
            <FormField label="Notice" error={noticeOk ? undefined : 'Enter 0 to 365 days.'}>
              {(c) => (
                <NumberField
                  {...c}
                  value={options.noticeDays}
                  unit="days"
                  min={0}
                  max={365}
                  onValueChange={(n) => setOptions((o) => ({ ...o, noticeDays: n }))}
                />
              )}
            </FormField>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
