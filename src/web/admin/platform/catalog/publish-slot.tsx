import { useState } from 'react';
import { CATALOG_HOLD_COPY } from '@/shared/copy/catalog-hold.ts';
import { isStepUp } from '@/web/lib/step-up.ts';
import { Button, toast } from '@/web/ui/index.ts';
import type { MatrixPlan } from './matrix-model.ts';
import { PublishDialog } from './publish-dialog.tsx';
import { HeldDialog } from './publish-impact.tsx';
import { useCancelHold, usePublishHold, usePublishStatus } from './publish-queries.ts';

/** Publish in the header of a draft: enabled once everything is saved and the stored draft has no error. */
export function PublishSlot({
  version,
  plans,
  blocked,
  dirty,
}: {
  version: number;
  plans: readonly MatrixPlan[];
  blocked: boolean;
  dirty: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { data: hold } = usePublishHold(version);
  // A held publish has its own button; a second wizard would only end in a 409. The dialog stays mounted to show the hold it just made.
  const held = hold && hold.cancelledAt === null && hold.startedAt === null;
  return (
    <>
      {held ? null : (
        <Button disabled={blocked || dirty} onClick={() => setOpen(true)}>
          Publish
        </Button>
      )}
      <PublishDialog version={version} plans={plans} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** The run a version already started: Publishing while it runs, Resume publish after it failed. Nothing when done or never run. */
export function ResumeSlot({ version, plans }: { version: number; plans: readonly MatrixPlan[] }) {
  const [open, setOpen] = useState(false);
  const { data: run } = usePublishStatus(version, true);
  if (run?.kind !== 'publish' || run.status === 'done') return null;
  return (
    <>
      <Button
        variant={run.status === 'failed' ? 'primary' : 'outline'}
        onClick={() => setOpen(true)}
      >
        {run.status === 'failed' ? 'Resume publish' : 'Publishing…'}
      </Button>
      <PublishDialog resume version={version} plans={plans} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** A publish on hold: the button that opens when it applies and cancels it. Nothing once it applied or was cancelled. */
export function HoldSlot({ version }: { version: number }) {
  const [open, setOpen] = useState(false);
  const { data: hold } = usePublishHold(version);
  const cancel = useCancelHold(version);
  if (!hold || hold.cancelledAt !== null || hold.startedAt !== null) return null;
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        {CATALOG_HOLD_COPY.title}
      </Button>
      <HeldDialog
        open={open}
        onClose={() => setOpen(false)}
        scheduledFor={hold.scheduledFor}
        cancelling={cancel.isPending}
        onCancel={() =>
          cancel.mutate(undefined, {
            onSuccess: () => {
              toast.success(CATALOG_HOLD_COPY.cancelled);
              setOpen(false);
            },
            onError: (cause) => {
              if (!isStepUp(cause)) toast.error(cause, 'Could not cancel');
            },
          })
        }
      />
    </>
  );
}
